# lloom_api

FastAPI backend for the LLooM web app (`lloom_web/`).

## Install

From the repo root, with your virtualenv active:

```bash
pip install -e ./text_lloom -e "./lloom_api[dev]"
```

## Run

```bash
cd lloom_api
uvicorn app.main:app --reload
```

Then open http://127.0.0.1:8000/health and http://127.0.0.1:8000/docs.

To run it on a local model with no API cost, see [LOCAL_MODELS.md](LOCAL_MODELS.md).

## Test

From the repo root:

```bash
python -m pytest lloom_api/tests
```

## Configuration

- `LLOOM_DB_PATH` (optional): where the SQLite database is stored. Defaults to `lloom_api/lloom.db`.

## Execution error safety (#52)

`text_lloom.errors` classifies failures into fixed authentication/permission, rate/quota,
connection, timeout, unavailable model/endpoint, invalid response, configuration, and
unexpected-execution messages. It does not redact or retain provider exception text.
Job errors are sanitized before persistence and allowlisted again when serialized through
job, run, or cancellation responses. Historical records are not rewritten; unrecognized
historical errors display the generic execution message. Unknown diagnostic stages become
null. Normal result text, concepts, rationale and evidence are not diagnostic fields and
are preserved.

Context-local filters protect OpenAI, httpx/httpx2 and httpcore logging during construction,
requests, embeddings, session work and owned-client cleanup. Filters stay installed but are
inactive outside protected contexts, so overlapping operations cannot remove each other's
protection. Unrelated application logs and concurrent unprotected contexts remain visible.
Configure custom logging handlers before starting work; custom providers that print or log
through unrelated logger names must implement the same safe diagnostic contract.

Unexpected request failures return a fixed 500 detail before ASGI can log a raw traceback;
normal HTTP and validation contracts remain unchanged. Startup/shutdown failures also use
safe exceptions. Cancellation, retry decisions, client ownership and partial/missing-score
behavior remain unchanged. Failed chat calls can still yield missing results; sanitization
does not make every dropped response fail the whole job.

Offline security coverage is in `tests/test_security.py` and
`text_lloom/tests/test_errors.py`, alongside the existing settings and lifecycle tests.
Use the offline commands below with a pre-provisioned tokenizer cache. Production browser
verification uses `lloom_web/tests/settings_backend.py --results --drafts`, temporary SQLite,
fake operations and blocked provider transports. If port 8001 is occupied, pass `--port 8127`,
point Next's `LLOOM_API_BASE_URL` at that server, and set `LLOOM_TEST_BACKEND_URL` for browser
suites. `PLAYWRIGHT_EXECUTABLE` optionally selects an already-installed Chromium executable.
Never point these tests at a development database or real credentials.

Existing database records and previously collected external logs may still contain raw
historical errors. This change does not delete them, secure arbitrary third-party logging,
or add authentication/secret storage. No real-provider execution is part of verification.

## Model settings (B4.1)

The settings router implements D1.1 B4's model-settings portion. Shared B4.2 fixtures are unchanged. No run creation/execution, results, or frontend settings integration is added here.

Configuration precedence:

1. A saved UI settings row, using its saved key.
2. Developer `LLM_*` configuration, parsed by `text_lloom.llm.read_env_settings`.
3. Developer `OPENAI_API_KEY`, using LLooM's default mix.

An existing invalid configuration returns an error; it never silently falls through to another source. With nothing configured, GET returns `openai`, `default`, and `hasKey: false`; model construction and testing return `400 {"detail":"No model configured"}`.

The server reads process environment variables, not `.env` files automatically. From `lloom_api/`, `uvicorn app.main:app --reload --env-file ../.env` explicitly loads an existing root `.env`. Do not load real credentials for automated tests. See `text_lloom/README.md` for `LLM_*` variables. Backend UI/OpenAI-key configurations use the official OpenAI endpoint; alternate endpoints use `LLM_*`. Notebook SDK environment behavior remains unchanged.

The default mix is centralized in `text_lloom.llm.DEFAULT_MODEL_NAMES`: mini for distill/score, GPT-4o for synthesis/review, and `text-embedding-3-large` for embedding. Explicit chat selection uses `build_models` for all chat roles. Clients are fresh per operation; backend-owned clients close in the operation's event loop. Injected factories retain ownership, unless they explicitly supply a cleanup callback to `JobManager`.

### Endpoints

`GET /settings/models` returns metadata only:

```json
{"provider":"openai","model":"default","hasKey":true}
```

Developer `LLM_*` settings return `provider: "other"`, the actual model, and a display `baseUrl` with user information, query, fragment, and known key values removed. `hasKey` means a nonblank credential is configured, not that authentication succeeded. Local providers may use a placeholder key. API keys are never included in responses.

`PUT /settings/models` accepts:

```json
{"provider":"openai","model":"default","apiKey":"test-key"}
```

It returns the same metadata as GET and makes no provider call. Only `openai` can be saved. `apiKey` can be omitted or blank to preserve an existing saved UI key. With no stored key, blank-key saves fail with 400 even if environment credentials exist: they are not implicitly copied into SQLite. Unsupported providers/models, extra fields, and invalid bodies return a sanitized 422. A missing key on an existing saved row reports `hasKey: false`; operations requiring models fail until repaired.

`POST /settings/models/test` accepts the same optional JSON body. Without a body, or with JSON `null`, it tests the current configuration. With a body, it tests unsaved values, borrowing only an existing saved UI key if the supplied key is blank. An empty object is invalid. No test configuration is persisted.

```json
{"ok":true,"error":null}
```

Provider failures return HTTP 200 with `ok: false` and a sanitized, actionable `error`; configuration errors return 400 and invalid bodies return 422. The probe sends one score-model Chat Completions request with `max_tokens: 5`, a ten-second SDK and wall-clock timeout, and retries disabled. It makes no embedding request. Only this endpoint contacts a provider and can incur a small API charge. The probe suppresses provider transport/debug logs in its own execution context; unrelated concurrent application logs are unaffected.

Settings keys are stored in the local SQLite table as specified for this prototype. Request secrets use Pydantic `SecretStr`; the settings-only validation handler prevents FastAPI's invalid-input echo. Raw constructor/provider errors are not returned or logged by these endpoints. Existing LLooM pipeline retry/error logging is unchanged and should be reviewed when connecting real execution in B7.

### Supported chat models and migration follow-up

UI settings currently accept `default` and the chat entries in the existing `MODEL_INFO` registry: `gpt-3.5-turbo`, `gpt-4`, `gpt-4-turbo-preview`, `gpt-4-turbo`, `gpt-4o`, and `gpt-4o-mini`. This is construction support, not a guarantee of account access or continued provider availability. Embedding names are not accepted as chat selections. Pydantic v2 is declared explicitly because these request models use v2 validation APIs; no new library is installed by this feature.

Checked 2026-11-28: [OpenAI deprecations](https://developers.openai.com/api/docs/deprecations) lists GPT-4o/GPT-4o mini shutdown on January 14, 2027, with `gpt-6-luna` recommended. B4.1 preserves defaults; no migration or metadata/pricing changes are made.

The [GPT-6 Luna model page](https://developers.openai.com/api/docs/models/gpt-6-luna) confirms Chat Completions support. Existing `build_models` can construct an unregistered model when all metadata is supplied through `LLM_*`, but that alone does not validate execution compatibility. A separate migration needs:

- Verified registry metadata, including the distinct maximum input limit and total context window. Do not copy the old context limit.
- An accurate tokenizer mapping. The installed tiktoken mapping lacks GPT-6; LLooM currently falls back to an approximate `cl100k_base` count for unknown models.
- Review of temperature, reasoning behavior, output budgets, and `max_tokens` versus `max_completion_tokens`. The current probe's legacy parameter is compatible with the registered chat family, but is not a universal reasoning-model contract. See [Chat Completions parameters](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create).
- Verified pricing and account-tier rate limits. The current two-price tuple cannot represent every cached/long-context pricing variation. No replacement prices or limits should be guessed.
- Recorded/offline regression checks for LLooM's expected JSON/text outputs, truncation, and cost estimates. A five-token connection test proves neither pipeline quality nor embedding compatibility.

### Independent manual verification

Use a new temporary database and port to avoid changing development settings. From the repository root in PowerShell:

```powershell
$env:LLOOM_DB_PATH = Join-Path $env:TEMP ("lloom-settings-" + [guid]::NewGuid() + ".db")
python -m uvicorn app.main:app --app-dir lloom_api --port 8001
```

Open `http://localhost:8001/docs`. GET metadata, PUT `openai/default` with a test key, GET again, then PUT a model change with a blank key and confirm `hasKey` stays true. Restart against the same temporary path to check persistence. Supply a different body to POST test, then GET to confirm it was not saved. A dummy key should fail authentication safely; real connection verification requires intentionally supplying a real credential and makes the single bounded request.

For curl on Windows, save the request JSON in a temporary `model-settings.json` file and use:

```text
curl.exe http://localhost:8001/settings/models
curl.exe -X PUT http://localhost:8001/settings/models -H "Content-Type: application/json" --data-binary "@model-settings.json"
curl.exe -X POST http://localhost:8001/settings/models/test
curl.exe -X POST http://localhost:8001/settings/models/test -H "Content-Type: application/json" --data-binary "@model-settings.json"
```

### Offline regression tests

Tests use temporary databases and dummy credentials; SDK completions are mocked. `tests/offline.py` blocks outgoing HTTP/socket connection helpers while permitting in-process TestClient requests. Existing token-counting tests need tiktoken's public data tables cached beforehand; provisioning these static files is separate from running tests and never calls a model API.

PowerShell, from the repository root (use any dedicated tokenizer cache):

```powershell
$env:PYTHONPATH = "$PWD/lloom_api/tests"
$env:TIKTOKEN_CACHE_DIR = "$PWD/.playwright-mcp/b4-token-cache"
# One-time static tokenizer data setup, if the cache is not already populated:
python -c "import tiktoken; tiktoken.get_encoding('cl100k_base'); tiktoken.get_encoding('o200k_base')"
python -m pytest -p offline lloom_api/tests -q
python -m pytest -p offline text_lloom/tests/test_llm.py text_lloom/tests/test_llm_openai.py text_lloom/tests/test_workbench.py text_lloom/tests/test_a1_imports.py text_lloom/tests/test_a2_cost_estimates.py text_lloom/tests/test_a4_progress.py -q
git diff --check
```
