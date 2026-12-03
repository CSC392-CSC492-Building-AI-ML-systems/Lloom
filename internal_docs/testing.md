# Reproducible offline verification

> **W10A status (2026-12-01): accepted.** W1–W9 are complete and merged; W10A documentation, automated checks, isolated mocked browser acceptance, and owner-confirmed manual UI inspection are complete. Remaining manual checks were waived for W10A and are not claimed as passed. W10B deployment and live production checks remain pending. No paid provider calls were made.

Canonical regression instructions, consolidated from the component READMEs. These are
**not real-provider benchmarks**. Automated execution uses dummy credentials/fake operations,
temporary databases, and blocked provider transports. Never point these suites at a real
provider or development database. Do not load a private `.env` for tests.

## Prepare once, with internet available

Use the root `.venv` and [shared resource provisioning](../README.md#get-started). The
recommended tokenizer cache is `.playwright-mcp/b4-token-cache` (ignored). Provision both
`cl100k_base` and `o200k_base` plus NLTK `punkt_tab` before offline execution; missing resources
must not be mistaken for a provider defect. If you use `NLTK_DATA`, keep it consistent across
provisioning and tests. Scientific/JIT imports can make initial test startup slow.

For full library/widget regressions, build the original notebook assets from the root:

```text
npm ci
npm run build
```

This is separate from the Next.js build and unnecessary for the ordinary web demonstration.
Install frontend dependencies with `npm ci` from `lloom_web`.

## Python regressions

Windows CMD, root, after activating `.venv`:

```cmd
set "PYTHONPATH=%CD%\lloom_api\tests"
set "TIKTOKEN_CACHE_DIR=%CD%\.playwright-mcp\b4-token-cache"
python -m pytest -p offline lloom_api/tests text_lloom/tests -q
python -m pytest -p offline lloom_api/tests/test_security.py text_lloom/tests/test_errors.py -q
```

macOS/Linux equivalent:

```bash
export PYTHONPATH="$PWD/lloom_api/tests"
export TIKTOKEN_CACHE_DIR="$PWD/.playwright-mcp/b4-token-cache"
python -m pytest -p offline lloom_api/tests text_lloom/tests -q
python -m pytest -p offline lloom_api/tests/test_security.py text_lloom/tests/test_errors.py -q
```

`lloom_api/tests/offline.py` blocks normal requests, httpx/httpx2 provider transports and
socket connection helpers, while allowing in-process TestClient requests. Shared B4.2 fixtures
are in `lloom_api/tests/conftest.py`. Tests use temporary SQLite paths and dummy models; no
application database is needed. Test subsets include `test_settings.py`, `test_runs.py`,
`test_jobs.py`, `test_results.py` and `test_projects.py`, plus library costs, progress, retry,
review, selection, import/widget and notebook compatibility tests.

Security tests cover synthetic credentials, headers, URLs, dataset/response content, unknown
errors, SDK logging, overlapping async/thread contexts, sync embeddings, construction,
session operations, cleanup, startup, legacy serialization and cancellation. They assert
absence from captured output/logs, persistence and APIs, while legitimate results stay intact.

## Frontend checks

From `lloom_web` (CMD or POSIX; PowerShell may require `npm.cmd`):

```text
npm test
npm run check
npm run build
```

Node's runner uses the installed TypeScript compiler and lightweight source loader; no new
test framework. The loader replaces server-only/NextResponse only inside unit tests. Contracts,
ownership, nullable/zero costs, safe errors, mutation guards, polling races, results selectors,
export forwarding and fixture costs are controlled tests, not actual backend execution.
Next build checks the real server/client boundaries and may fetch Google Fonts during setup.

W8 adds `tests/ui-completion.test.mjs` for dashboard name/description matching, whitespace,
ordering, no-match behavior, desktop/mobile shared search wiring, fixture separation, unsupported
control removal, Outlier score completeness/query context, and Help dialog guidance. The isolated
Docker/browser smoke additionally exercised authenticated dashboard search/clear and mobile
search, Help Escape/focus restoration, and fixture Outlier Details/document navigation. Re-run
that stack manually after changing those UI boundaries; it uses the isolated `lloom-w8-smoke`
Compose project and must be removed with its own project name and volume only.

## Production browser tests

Use **8001** for the isolated backend and **3001** for Next, separate from demo ports 8000/3000.
Use an existing Playwright installation via `PLAYWRIGHT_MODULE`, optionally selecting an
existing Chromium with `PLAYWRIGHT_EXECUTABLE`. If unavailable, provision tools separately
from project dependencies; these setup commands download packages/browser, not models.

Windows CMD:

```cmd
set "LLOOM_BROWSER_TOOLS=%TEMP%\lloom-browser-tools"
npm install --prefix "%LLOOM_BROWSER_TOOLS%" --no-save --package-lock=false playwright
set "PLAYWRIGHT_MODULE=%LLOOM_BROWSER_TOOLS%\node_modules\playwright"
node "%PLAYWRIGHT_MODULE%\cli.js" install chromium
```

macOS/Linux:

```bash
export LLOOM_BROWSER_TOOLS="${TMPDIR:-/tmp}/lloom-browser-tools"
npm install --prefix "$LLOOM_BROWSER_TOOLS" --no-save --package-lock=false playwright
export PLAYWRIGHT_MODULE="$LLOOM_BROWSER_TOOLS/node_modules/playwright"
node "$PLAYWRIGHT_MODULE/cli.js" install chromium
```

In terminal A at the repository root, activate `.venv`, set the tokenizer cache as above, then:

```text
python lloom_web/tests/settings_backend.py --results --drafts
```

Wait for Uvicorn readiness. This helper clears `LLM_*`/`OPENAI_*` only in its own process,
uses a temporary database, mocks completions, blocks provider HTTP and implicit resource
downloads, and supplies test-only fake generation/scoring. `--results` implies execution.
Do not pass `--database` for ordinary runs: that optional path is for the owned restart test.

Terminal B, from the root, Windows CMD:

```cmd
cd lloom_web
set "LLOOM_API_BASE_URL=http://127.0.0.1:8001"
npm run build
npm run start -- --hostname 127.0.0.1 --port 3001
```

macOS/Linux equivalent:

```bash
cd lloom_web
export LLOOM_API_BASE_URL=http://127.0.0.1:8001
npm run build
npm run start -- --hostname 127.0.0.1 --port 3001
```

Terminal C, from `lloom_web`, with Playwright variables set in **this** terminal too:

```text
node tests/run-browser.mjs
node tests/run-browser.mjs --live
node tests/run-browser.mjs --drafts
node tests/run-browser.mjs --execution
node tests/run-browser.mjs --results
node tests/run-browser.mjs --fixtures
node tests/results-performance.mjs
```

Run sequentially, not concurrently against shared helper controls. `LLOOM_BROWSER_URL`
defaults to `http://localhost:3001`. For an occupied test backend port, the helper accepts
`--port`; also update Next's URL and `LLOOM_TEST_BACKEND_URL` for draft/execution/results
suites. The restart suite below is fixed to 8001.

| Suite | What it actually verifies |
|---|---|
| Default | Controlled frontend settings, loading, errors, duplicate prevention and mobile UI |
| `--live` | Actual FastAPI settings/persistence, CSV+JSON uploads, workspace/Recents and fixtures; mocked provider calls |
| `--drafts` | Actual draft create/refresh/edit, same ID/count and backend estimates; some null/zero/status cases seeded through helper-only routes |
| `--execution` | Actual JobManager/SQLite lifecycle, progress/reopen, cancellation/races, failed same-ID retry, costs/model metadata; fake operations |
| `--results` | Real persisted sessions/B10, Explorer/details/modal history, native/scoped/download CSV+JSON comparison, grouping, errors and responsive layouts |
| `--fixtures` | Separate simulated execution, cancellation/retry and results |

Execution/results suites also identify controlled frontend interruptions such as polling 503,
ambiguous accepted retry responses and download failures. Helper edge fixtures deliberately
seed null/absent scores, duplicate IDs or empty completed collections; these are not native
algorithm outputs. Tests intended to verify execution use actual JobManager transitions.
No native API download success should be described as proof of correct export semantics.

For interactive offline review, save **dummy-only** in the helper's Model Settings, upload
[the demo CSV](../examples/customer-feedback.csv), create/start a draft, then explore/export.
Helper-only controls (never present in application routes): POST `/__test__/execution?hold=distill`,
`?fail=true`, or `?hold=finish`; POST `/__test__/release` releases gates. Hold/release demonstrates
refresh, cooperative cancellation or completion winning a late cancellation race.

Gracefully stop the helper so gates/workers finish and its temporary database is removed:

```text
curl -X POST http://127.0.0.1:8001/__test__/shutdown
```

Use `curl.exe` on Windows if needed; stop the temporary Next server too. Do not terminate
unrelated demo/development servers or delete their databases.

## Environment and saved-credential restart cases

After stopping the regular helper, restart it with `--environment` or `--developer` (fresh
DB each time, optionally without --results/--drafts), then run the matching browser flag.
These test environment-only blank-key rejection and developer read-only/restoration.

For `node tests/run-browser.mjs --persistence`, leave **8001 free**, keep the production Next
server on 3001 pointed at 8001, and configure the interpreter override before running:

```cmd
rem From the repository root, in the browser-test terminal:
set "LLOOM_TEST_PYTHON=%CD%\.venv\Scripts\python.exe"
cd lloom_web
node tests/run-browser.mjs --persistence
```

POSIX: `export LLOOM_TEST_PYTHON="$PWD/.venv/bin/python"` from the root, then the same cd/node
commands. The existing runner otherwise defaults to the historical `text_lloom/.venv` path.
It owns its child server and temporary database, saves dummy-only, navigates/reloads, changes
a model with blank key, restarts the backend against the same DB and verifies exact dummy
credential reuse. It cleans up only its own processes/directory.

## Performance evidence and final review

`results-performance.mjs` measures 10,000 documents, 20 concepts and 200,000 scores, reporting
environment, payload size, validation/indexing, matrix, warm filter/sort and heap. It measures
Node execution, not browser frames/network/inference. A previously recorded Windows run
(Node 22.13.1, Ryzen 7 6800H) reported 19.57 MiB JSON, 392 ms validation/indexing, 165 ms
initial six-column matrix, 3.2 ms median / 5.2 ms maximum warm filter/sort over 20 iterations,
and 107 MiB heap including raw/validated data and loader. This historical observation is not
a performance guarantee; rerun on the target machine and retain its environment/output.

From the repository root finish with `git diff --check`. For review, distinguish controlled
frontend responses, real isolated FastAPI with fake operations, and optional real-provider
manual demonstrations. Automated success does not establish model quality or hardware capacity.

## W10A acceptance record

> **Status: accepted (2026-12-01).** W10A is complete. The project owner accepted the documentation audit, automated verification, browser acceptance, and manual UI inspection. No paid provider requests were made. This status does not convert unperformed checks into passed checks.

### Automated checks performed during W10A

- `lloom_web`: `npm.cmd test` passed, 63 tests covering authentication/account, dataset management, drafts, execution controls, results, grouping, Outlier Details, exports, and navigation contracts.
- Backend/library offline suite: the full run reported 471 passes and one stale expected-message assertion in `test_limits.py`. The assertion was corrected against the existing 422 response; the corrected test passed, and a focused `test_results.py`, `test_jobs.py`, and `test_limits.py` run passed 49 tests. The full suite was not rerun after that assertion correction.
- Production Compose configuration validation passed without starting services or rebuilding images. Changed-document relative file links and heading links resolved; Python/Node helper syntax checks and `git diff --check` passed.
- A browser pass against current Next.js source and an isolated FastAPI helper completed local development sign-in; model credential probe/save with `dummy-only`; CSV upload; project and draft setup; estimate/review; deterministic mocked execution; results, concept matrix, grouping, concept/document details, Outlier Details with grouping context, CSV/JSON exports; and forced failure followed by Retry.
- The repository Node Playwright runner and its persistence scenario were not run: the environment lacked the Playwright Node package, the cached W9 web image did not match current assets, and the host Python environment lacked `cryptography`. Browser checks above were performed through the available Playwright service. Google OAuth and browser cancellation were not verified; a further run-start attempt was rejected after the W9 rate limit was reached.

### Manual inspection and verification carried forward

- The project owner confirmed manual UI inspection for W10A. The supplied dashboard, project page, and concept explorer captures show the reviewed interface. The concept matrix uses deterministic mocked results and is illustrative only; it is not evidence of analysis quality.
- W8 retained 63 frontend tests, lint/type/format/build checks, and isolated Compose/browser smoke for dashboard, search, Help, responsive layout, and fixture Outlier Details. Manual completed-result verification had been deferred because a completed analysis was unavailable then; W10A's mocked browser workflow exercised the completed-results interface.
- W9 retained 472 backend/library tests, 63 frontend tests, quality checks, production image builds, Compose/Caddy validation, mocked-provider resource/admission checks, and the measurements in [the W9 report](w9-production-hardening.md). W9 manual Compose acceptance was waived and was not performed.
- W10A did not rerun every W1–W9 test, rebuild production images, test Google OAuth, perform a browser cancellation or account deletion, run Docker-volume restart/backup/restore verification, or make real-provider requests. These unperformed W10A manual checks were waived; they are not reported as passed.

### Deferred to W10B

The deployment developer owns production Google OAuth, public HTTPS, account-isolation acceptance on the deployed system, persistent-storage survival, backup/restore on an isolated target, and live production acceptance. Any real-provider analysis requires explicit approval for the associated spend. The deployment checklist is in [the operations guide](../deploy/README.md#production-acceptance-checklist). W10A's mocked results must not be represented as genuine provider analysis.
