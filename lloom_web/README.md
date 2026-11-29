# LLooM Web

Home, Create Project, UUID workspaces, persistent drafts, model settings, and run execution now use FastAPI. Completed backend runs now expose persisted results and CSV/JSON concept-summary exports. Add Dataset remains disabled for backend projects.

Copy `.env.example` to `.env.local` in this directory. `LLOOM_API_BASE_URL` defaults to `http://localhost:8000`; restart Next.js after changing it. The example is versioned and local overrides are ignored. Start FastAPI separately using `../lloom_api/README.md`.

Creation sends multipart `name`, `description`, and repeated `files` fields through the narrow `POST /api/projects` Route Handler. It reuses the server-only client and a 60-second backend timeout; reads retain the 10-second default. No Server Actions, public backend URL, CORS changes, or automatic mutation retries are involved. No application upload-size cap is imposed; uploads are buffered, so this local prototype is not designed for large-file streaming. A lost response can follow a successful creation: check Recents before retrying an ambiguous failure.

The workspace retrieves persisted project and dataset metadata, columns, text columns, row counts, and sample rows. Only a backend 404 produces project-not-found; other failures offer reload/retry. API contracts and validation are independent of fixture types. Metadata and workspace share a request-scoped detail lookup. Recent/detail requests use `cache: "no-store"`. Home also refreshes on activation to update restored client navigations. Recent-row prefetch is disabled because detail retrieval updates `lastOpened`. There is no polling while Home stays open.

Explicit demo IDs (`1`, `2`, `3`, and `fixture-project`) retain their simulated workflows. This compatibility decision is centralized in `projects/[projectId]/project-data.ts`; backend failures never select a fixture. Backend workspaces do not receive the simulation provider. New Run opens real configuration, Draft rows link to persistent Review, and other statuses link to persistent Progress. Completed real runs provide View Results and Execution Summary. Add Dataset is disabled for backend projects; explicit fixture projects retain the locally validated selection-only demonstration. Dataset details use compact disclosures within the existing cards.

Manual integration check: open Home, choose New project, enter a name/description, select CSV and/or JSON files with a text column, and submit. Inspect the UUID workspace, expand dataset previews, refresh, return using Projects or the logo, then reopen the project from Recents. Invalid uploads retain values/files for correction. The direct fixture URLs below remain available for simulation demos.

## 1. Overview

LLooM Web is the Next.js 16 / React 19 frontend for Language Model-based Concept Induction: discovering and inspecting concepts in text collections. It demonstrates project workspaces, run configuration/review, simulated execution, Concept Explorer, Concept Details, and Document Details.

**Explicit fixture routes remain illustrative demos.** Real projects use backend execution, persisted results, and backend exports. `src/fixtures/projects.ts` defines fictional dataset metadata and sample rows; `src/fixtures/run-results.fixtures.ts` generates illustrative documents, concepts, scores, evidence, and rationales. Those results are not derived from the sample rows or a connected LLooM backend.

## 2. Getting Started

Requires Node.js 20.9+ and npm. From the repository root:

```bash
cd lloom_web
npm ci
npm run dev
```

Open http://localhost:3000. The script is `next dev`, without a custom port; if 3000 is occupied, substitute the port printed by Next.js throughout this guide.

```bash
npm run check   # ESLint, TypeScript, source formatting
npm run build   # Production build
npm run start   # Serve the production build
npm test       # Offline settings contracts, safety, model registry and fixture costs
```

Individual checks: `npm run lint`, `npm run typecheck`, `npm run format:check`. `npm run format` formats `src/**/*.{ts,tsx,css}`; these formatting scripts do not cover README Markdown. Use `npm ci` for locked dependencies, or `npm install` when intentionally updating them.

## 3. Site Map

| Screen | Route or state | Access |
|---|---|---|
| Landing Page | `/` | Project list/search |
| Create Project | `/projects/new` | CSV/JSON upload and persisted project creation |
| Project Workspace | `/projects/[projectId]` | Backend UUID project or explicit fixture demo; Add Dataset is disabled for backend projects |
| Configure Run | `/projects/[projectId]/runs/new` | Defaults, or `?draft=run-3` in project 1 |
| Fixture Review | `/projects/[projectId]/runs/new/review` | Existing fixture configuration and simulation |
| Draft Review | `/projects/[projectId]/runs/[runId]/review` | Persisted backend draft, estimate, Edit link, and explicit Start |
| Edit Draft | `/projects/[projectId]/runs/[runId]/edit` | Load saved configuration and update the same run |
| Run Progress | `/projects/[projectId]/runs/[runId]/progress` | Persisted backend run, completed fixture, explicit preview, or temporary run |
| API & Model Settings | `/settings/models` | Effective model metadata, persistent settings, bounded connection tests |
| Concept Explorer | `/projects/[projectId]/runs/[runId]/results` | Completed supported run |
| Concept Details | `/projects/[projectId]/runs/[runId]/results/concepts/[conceptId]` | Concept in that run |
| Document Details | Concept Details plus `?document=[documentId]` | Modal; not a separate route |

```text
Landing → Project Workspace → Configure Run → Review Run → Run Progress
                   ↑                                          ↓
                   └──────────────────────────────── Concept Explorer
                                                       ↓
                                                 Concept Details
                                                       ↓
                                             Document Details modal

Landing → Create Project (form prototype)
Profile menu → API & Model Settings
```

## 4. Fixture Reference

| Project ID | Name | Run ID and status |
|---|---|---|
| `1` | Customer Feedback Analysis | `run-3`: Draft; `run-2`, `run-1`: Completed |
| `2` | Reddit Discussion Analysis | `reddit-run-1`: Completed |
| `3` | Survey Responses | No runs or dataset fixtures; empty workspace |

In project 1, **Run 3 — New experiment** demonstrates draft Resume, **Run 2 — Political posts analysis** demonstrates political results, and **Run 1 — 2025 survey** demonstrates survey results. Project 2's **Run 1 — Community themes** offers another completed political example. All completed fixture runs support Explorer and both details interfaces after refresh.

Review shows an illustrative **Estimated cost (USD)** for generation plus scoring: the unchanged Run 3 draft shows `~$0.42`. Default configurations have separate fixture estimates. Editing any configuration field without an exact estimate fixture shows **Not available**, so an old estimate is never carried onto a new configuration. Results show estimated and actual costs separately. **Actual cost** is currently **Not available** for every fixture run; a future authoritative `actualCost` value is required, not a database default or a simulated amount.

| Project / run | Concept ID | Useful document or state |
|---|---|---|
| `1` / `run-2` | `political-posts-concept-1` — Fighting Injustice | `0002`: match, score 1.00 with evidence; `0001`: non-match, score 0.00 without evidence |
| `1` / `run-2` | `political-posts-concept-6` — Environmental Policy | Intentionally has zero matches |
| `1` / `run-1` | `survey-2025-concept-1` — Customer Support | `0002`: match; no document metadata |

Political results offer **Likes (synthetic)** grouping; this is illustrative result metadata, not a column in an actual dataset. Survey results offer All Documents. Use the filtered URL below to demonstrate a specific slice without configuring it manually.

Scores express ordered agreement with inclusion criteria, not probabilities. Matches score 1.00; lower known scores appear under Non-matches. Missing scores differ from zero. Outlier is a derived category and has no details interface.

## 5. Direct Demo URLs

These examples work in a fresh browser session after starting the server. Completed fixture results need no simulated execution. Progress previews start a new simulation on arrival.

| Demo | Copyable local URL |
|---|---|
| Landing | http://localhost:3000/ |
| Create Project form | http://localhost:3000/projects/new |
| Project Workspace | http://localhost:3000/projects/1 |
| Empty workspace | http://localhost:3000/projects/3 |
| Configure / Resume fixture draft | http://localhost:3000/projects/1/runs/new?draft=run-3 |
| Review fixture draft | http://localhost:3000/projects/1/runs/new/review?draft=run-3 |
| Success progress preview | http://localhost:3000/projects/1/runs/demo-success/progress |
| Failure progress preview | http://localhost:3000/projects/1/runs/demo-failure/progress |
| Political Explorer | http://localhost:3000/projects/1/runs/run-2/results |
| Survey Explorer | http://localhost:3000/projects/1/runs/run-1/results |
| Reddit Explorer | http://localhost:3000/projects/2/runs/reddit-run-1/results |
| Concept Details / Matches (default) | http://localhost:3000/projects/1/runs/run-2/results/concepts/political-posts-concept-1 |
| Non-matches | http://localhost:3000/projects/1/runs/run-2/results/concepts/political-posts-concept-1?view=non-matches |
| Filtered Matches (synthetic Likes slice) | http://localhost:3000/projects/1/runs/run-2/results/concepts/political-posts-concept-1?groupBy=syntheticLikes&slice=likes-30-69&view=matches |
| Document Details (matching 0002) | http://localhost:3000/projects/1/runs/run-2/results/concepts/political-posts-concept-1?document=0002 |
| Document Details (zero-score 0001) | http://localhost:3000/projects/1/runs/run-2/results/concepts/political-posts-concept-1?view=non-matches&document=0001 |
| API & Model Settings | http://localhost:3000/settings/models |

Runs started from Review receive temporary `sim-*` URLs. Obtain those by starting a run; they require the same in-memory project session. Similarly, complete a `demo-*` progress preview before opening its results. A fresh results-only visit cannot recover a temporary run.

## 6. Demo Walkthrough

### Short demo: completed results, no execution required

1. Open Political Explorer above. Explain that counts and documents are illustrative fixtures.
2. Inspect concept bars, the zero-match concept, and the derived Outlier category.
3. In Concept Matrix, use Likes (synthetic). Open a Fighting Injustice bubble to carry its slice into Concept Details, or click its name/bar for all documents.
4. Switch Matches / Non-matches, search a document ID, change sort/slice, and paginate.
5. Click View. Inspect full text, synthetic metadata, ordinal score, evidence, and rationale. Non-matches can lack evidence; zero is a valid score.
6. Close with Escape or the close button; table filters and position remain. Demonstrate Back/Forward, then copy the modal URL and refresh to show completed fixture deep links.

### Full workflow: simulated execution

1. Open the fixture workspace directly at http://localhost:3000/projects/1.
2. Resume Run 3 — New experiment, or choose Configure New Run for defaults. Draft edits are temporary.
3. Inspect the data configuration and concept-generation settings, then proceed to Review Run. Review the illustrative total estimated cost. Return to Configure and edit a setting to demonstrate an unavailable estimate.
4. Click Start Run. Inspect the configuration summary and simulated distillation, clustering/synthesis, review, and scoring stages.
5. Wait for completion, or click **View Completed Results** while active to finish immediately and open the preview. No provider requests occur.
6. Explore concepts/matrix cells, open Concept Details, switch Matches / Non-matches, and open Document Details.
7. Return to the same workspace to see the temporary run. Refreshing or leaving that project discards it; completed fixture runs remain available.

For a predictable failure during first-round synthesis, use the Failure progress preview. The failure reason appears in Current Activity. Failed and cancelled runs offer **Retry**, which opens a confirmation with the estimated cost and real-run charge warning. **Confirm Retry** preserves the run ID and configuration, clears progress/error, and restarts from Distill; dismissing the dialog changes nothing. This deterministic preview fails again on every attempt; no backend job is submitted or charges incurred. Cancellation still stops an active simulation. Frontend guards prevent duplicate confirmations; Phase 2 must also enforce duplicate-request protection server-side.

API & Model Settings uses the backend's effective configuration and supports the recommended default, GPT-4o, and GPT-4o mini. Test Connection is independent of Save Settings. Existing fixture run snapshots and simulated execution remain illustrative and are not connected to saved settings. See the integration and verification section below.

### File selection and error demo

Open Create Project, or choose **+ Add Dataset** in an explicit fixture workspace. File browsing and drag-and-drop use the same local validation queue. All selections remain visible, including unsupported formats and empty files. The existing table shows **Validating**, **Valid**, or **Error**, with concise per-file explanations. Remove invalid files or select corrected replacements. Create Project requires a nonempty name and at least one file, all files locally valid, and no submission in flight.

**Valid means client checks passed, not guaranteed backend acceptance.** CSV uses Papa Parse with comma separation, quote/escape/multiline handling, and 256 KiB chunks. A dedicated module worker scans the entire file and keeps column summaries. JSON uses native parsing in the worker and requires an array of objects with rows and columns. Common numeric/boolean/missing-only datasets are rejected; ambiguous object types, large numeric strings, and permissive CSV quote cases defer to FastAPI. Unclosed quotes and unexpected extra fields are detected where unambiguous. Type inference intentionally approximates pandas: named JSON dates, missing-value rules, encoding behavior, extreme numbers, and permissive parser behavior can differ. JavaScript JSON parsing rejects nonstandard constants that Python may accept. JSON still requires memory proportional to its complete document; very large CSV records may span chunks. No arbitrary file-size cap is introduced.

One file is validated at a time. Removing a file cancels its worker; clearing selections, closing the fixture dialog, and leaving the page terminate active workers. Stale callbacks cannot restore removed entries. Browser-restored pages restart any interrupted validation. Parsing remains off the main thread; no file contents are sent during local validation.

The backend validates every upload again. Errors with a unique explicit filename attach to that file and require removal/replacement. Unattributed errors (including the current generic no-text-column message) and duplicate-filename ambiguities stay at form level; no file is guessed and retry remains possible. Form values and file selections survive errors.

Add Dataset is disabled in backend workspaces with an explanatory message. Explicit fixture workspaces keep their demonstration: local validation runs, but submission sends no request and changes no dataset list.

### Automated and browser validation

```bash
npm test
```

Browser/live tests use a separate FastAPI process with `LLOOM_DB_PATH` pointing at an isolated database. No development projects need to be changed.

## 7. Current Limitations

- **Illustrative execution:** UUID workspaces show uploaded data; explicit demo routes and generated results remain fictional fixtures. No backend analysis is connected. Execution uses demo timing; seeds and model selections do not generate real results. Some configurations, such as survey `follow_up`, have no result preview.
- **Temporary state:** Run configuration edits and simulated runs are held in memory. Refreshing resets them; leaving the project discards its temporary runs. Saved backend drafts persist. Completed fixture results remain directly accessible.
- **Unimplemented operations:** Project Settings, Run Settings, Outlier Details, authentication, and advanced model settings remain unavailable. Add Dataset is disabled for backend projects and provides a locally validated selection preview in fixture projects. Model settings persist through FastAPI; connection testing is independent of saving. The Advanced tab remains unavailable.
- **Result access:** Only completed, supported runs have results. Unknown IDs are rejected, and empty project 3 cannot start a valid run. Historical completed-run progress summaries use illustrative configuration defaults.

## 8. Development Notes

| Location | Purpose |
|---|---|
| `src/app/` | Pages, workflow screens, results interfaces, global theme tokens |
| `src/components/` | Shared header, project, profile, and theme UI |
| `src/fixtures/projects.ts` | Fictional projects, dataset metadata/sample rows, and runs |
| `src/fixtures/run-results.fixtures.ts` | Generated illustrative documents, concepts, scores, evidence, and metadata |
| `src/fixtures/run-results.ts` | Shared result types, document selection, and counts |
| `src/fixtures/run-costs*.ts`, `src/fixtures/models.ts` | Nullable run costs, illustrative estimate snapshots, and shared model values/labels |
| `src/components/DatasetUpload.tsx`, `AddDatasetDialog.tsx` | Shared CSV/JSON selection, accessible errors, and Workspace selection modal |

Run `npm run check` and `npm run build` before review. When routes or fixtures change, update the demo examples and verify direct links in a fresh browser session, plus the simulated workflow.

See [AGENTS.md](./AGENTS.md) for conventions and [Figma](https://www.figma.com/design/ZD63PswmLrGbgtIn4OulsL/LLooM-Web-UI-Design) for visual references.


## Model settings integration (Phase 2.2 / 2.3)

The existing form retrieves fresh metadata on activation through `GET /api/settings/models`.
The two narrow Next.js handlers forward GET/PUT and POST test requests using the existing
server-only API client and `LLOOM_API_BASE_URL`. Requests/responses use `no-store`; no public
backend URL, automatic retries, or additional application dependencies are introduced.

The key input starts empty. **Credential configured** uses `hasKey` and does not identify
where the credential comes from. Blank saves preserve stored UI keys only. With only an
environment key, a blank save fails beside the key input; enter a new key to save UI settings.
Developer providers/models/base URLs appear read-only, with **Configure OpenAI instead** and
**Return to effective configuration**; switching alone does not persist anything.

Unchanged effective configurations are tested without a body. Edited OpenAI configurations
are tested with their unsaved values. Testing never saves settings. Editing clears old test
feedback; failed saves preserve input, and successful saves clear/remask the key. Keys are
sent only in request bodies and are never logged or stored in browser storage. The backend
stores saved UI credentials in its local SQLite database. Only allowlisted error messages
are displayed. The server-side probe timeout is 15 seconds and the browser timeout is 20,
allowing the backend's bounded 10-second call to finish. Aborting a browser request does not
guarantee cancellation of a provider call already started by the backend.

Selectable names (default, GPT-4o, and GPT-4o mini) are centralized in `src/fixtures/models.ts` and checked as a subset of chat entries
in `text_lloom/src/text_lloom/llm_openai.py`. There is no model-list endpoint; registry changes
require reviewing the UI subset and contract test. Registry metadata does not guarantee provider availability. Previously saved legacy names remain displayed without changing persisted settings; choose an offered model to save changes. Default selection remains unchanged. No prices,
rate limits, or tokenizer metadata are duplicated. Model migration is a separate backend task.

Project-run fixtures no longer carry costs. Illustrative historical costs are resolved by
`getFixtureRunCosts` separately; simulations retain their own nullable costs. Backend summary
cost fields are ignored. Persistent draft Review reads costs from `GET /runs/{id}`. Execution and results cost displays remain deferred. Backend projects still have no run actions or Add Dataset workflow.

### Reproducible verification

From `lloom_web`, after `npm ci`:

```powershell
npm.cmd test
npm.cmd run check
npm.cmd run build
```

Tests use Node's runner and the installed TypeScript compiler, not a new test framework.
The source loader replaces `server-only` and NextResponse only in Node unit tests; the real
Next.js boundaries and Route Handlers are also exercised by the build and browser checks.

For browser/live checks, start the isolated test backend from the repository root:

```powershell
.\text_lloom\.venv\Scripts\python.exe lloom_web/tests/settings_backend.py
```

This clears model environment configuration in its own process, uses a temporary database,
and mocks provider completions while blocking HTTP provider transports. It does not load
`.env` or open the development database. Wait for the Uvicorn ready message. In another
terminal, from `lloom_web`, use the production build:

```powershell
$env:LLOOM_API_BASE_URL = 'http://127.0.0.1:8001'
npm.cmd run start -- --port 3001
```

`tests/run-browser.mjs` uses an existing Playwright installation and Chromium. If Playwright
is not installed, install it into a separate temporary tools directory (no project dependency
or lockfile changes), then install its browser:

```powershell
$browserTools = Join-Path $env:TEMP 'lloom-browser-tools'
npm.cmd install --prefix $browserTools --no-save --package-lock=false playwright
$env:PLAYWRIGHT_MODULE = Join-Path $browserTools 'node_modules/playwright'
node (Join-Path $env:PLAYWRIGHT_MODULE 'cli.js') install chromium
node tests/run-browser.mjs
node tests/run-browser.mjs --live
```

The default browser suite uses controlled responses. `--live` exercises actual FastAPI
settings/persistence plus CSV/JSON project uploads, workspace/Recents navigation, and fixture
regressions; only provider calls are mocked. Run live tests only against the isolated backend.
They intentionally create test projects there. Ctrl+C stops the helper and releases its
temporary database. No development project needs modification or deletion.

For environment cases, restart the helper with `--environment` or `--developer` (each starts
a fresh temporary database), wait for readiness, then run the browser command with the same
flag. These cover environment-only blank-key rejection and developer read-only/restoration.
Backend settings regressions can be run from the root with the backend virtualenv:

```powershell
$env:PYTHONPATH = "$PWD/lloom_api/tests"
$env:TIKTOKEN_CACHE_DIR = "$PWD/.playwright-mcp/b4-token-cache"
.\text_lloom\.venv\Scripts\python.exe -m pytest -p offline lloom_api/tests/test_settings.py -q
git diff --check
```

For manual verification against your running backend, open `/settings/models`, confirm the
empty key field and credential status, save an OpenAI model/key, refresh, then change the
model and save with a blank key. Test edited values before saving and confirm that reloading
restores persisted settings. For provider testing without real requests, use the isolated
helper above and `dummy-only` (success) or `dummy-rejected` (sanitized failure). Never use
real credentials for automated verification.


Saved-credential regression: with port 8001 free and the production frontend on 3001
pointed at 8001, run `node tests/run-browser.mjs --persistence`. The runner starts its own
isolated backend, saves `dummy-only`, tests after navigation and reload, and tests a model
change with a blank key. It then restarts the backend process against the same temporary
SQLite file and repeats without saving a new key first. Provider completions strictly
require the expected dummy credential. The runner stops its child processes and removes
only its own temporary directory. `LLOOM_TEST_PYTHON` can override the test interpreter.
No existing backend server should be running on port 8001 for this command.


## Persistent drafts (Phase 2.4)

For backend projects, **New Run** opens `/projects/{projectId}/runs/new`. Next validates the
local editor and sends one explicit `POST /api/projects/{projectId}/runs`. Successful creation
replaces the URL with `/projects/{projectId}/runs/{runId}/review`. **Back** opens the saved
configuration at `/projects/{projectId}/runs/{runId}/edit`; Next PATCHes the same ID with the
complete configuration and recalculates the backend estimate. Refreshing Review retrieves
persisted configuration and costs; it does not read unsaved editor state or project-summary
cost fields. Returning to the workspace refreshes its saved run list. Navigation links that
would load project details disable prefetch to avoid incidental `lastOpened` updates.

The existing cards, controls, fixture routes and simulations are preserved. Backend datasets
supply column options and saved sample previews. Auto-generated IDs are labelled Auto in
previews rather than inventing identifiers. Only drafts have Review actions. **Start Run**
is disabled for backend drafts; it never starts a simulation or a backend job. Costs use the
existing USD formatter: null is Not available, while a genuine zero is ~$0.00. Actual costs
are not displayed as though a draft has executed. Null execution-model metadata stays
unrecorded; effective model settings are used when execution eventually begins.

Both server-only run functions and the two narrow Next mutation handlers reuse the existing
API client. Mutations have a 60-second backend timeout, reads retain 10 seconds, and the
browser allows 70 seconds. All requests/responses use no-store. Only known field errors cross
the error boundary. A genuine 404 or ownership mismatch produces not-found; other retrieval
failures offer retry, and non-Draft review/edit URLs explain why editing is unavailable.
Inputs survive failed submissions. Pending controls and an immediate guard prevent duplicate
submits. No mutation retries automatically. A failed/timeout POST can still have created a
draft: check the linked project workspace before retrying. Leaving or aborting the browser
request does not guarantee cancellation of backend work. Cancel navigation does not delete
an existing draft. Missing/invalid model settings link to the existing settings page in a
labelled new tab so unsaved input can remain open.

### Backend limitations retained

- Generation estimates do not explicitly account for synthesis rounds or the automatic-review
  toggle. Recalculation does not guarantee a changed number. The frontend never adjusts it.
- Model settings may change after estimation and before execution. The response has no
  estimation-model snapshot, so current settings are not presented as historical metadata.
- POST has no idempotency key; there is no draft-delete endpoint or automatic deletion.
- Concurrent edits have last-write-wins behavior and no revision/ETag check.
- Startup creates current tables but does not migrate older SQLite schemas. Development
  databases/backups are never deleted or migrated by these frontend changes/tests.
- Automatic IDs use `lloom_id`; backend preparation can overwrite a colliding column.
  Preprocessing can drop missing-text rows, and a resulting empty dataset may fail estimation.
  Draft estimates also need local NLTK/tiktoken resources. These require backend follow-up.
- Phase 2.5 owns execution, polling, cancellation and retry. Phase 2.6 owns results/exports and
  now uses shared response types accepting absent `RunResults.provenance` and
  `ResultGrouping.provenance`; no production provenance is invented from fixtures.

### Verification

`npm test` includes run-detail contracts, nullable/zero costs, numeric target normalization,
complete create/PATCH requests, timeout configuration, ownership/status guards, and structured
field errors. Existing settings/cost-fixture tests remain included. Run `npm run check`,
`npm run build`, and `git diff --check` as usual.

Use the backend virtualenv to start `python lloom_web/tests/settings_backend.py --drafts`
from the repository root. Wait for readiness. This uses a fresh temporary database, dummy
model credentials and mocked completions; provider HTTP and implicit tokenizer downloads
are blocked. NLTK `punkt_tab` and tiktoken vocabularies must already be provisioned locally
outside the test run. The helper defaults `TIKTOKEN_CACHE_DIR` to
`.playwright-mcp/b4-token-cache`; an explicit environment override is respected. Missing
resources fail offline rather than contacting a model or downloading data during a test.

Point the production frontend at `http://127.0.0.1:8001` and start it on port 3001 as described
above. With the documented Playwright setup, run:

```powershell
node tests/run-browser.mjs --drafts
node tests/run-browser.mjs
node tests/run-browser.mjs --live
```

The draft suite creates/uploads a real project, creates exactly one draft, refreshes/reopens
it, edits the same ID, and compares displayed costs with actual FastAPI responses. It also
checks missing settings, invalid columns, ownership, and fixture-seeded null/zero estimates
and non-Draft restrictions. The `--drafts` helper exposes test-only state seeding in its own
process/database; those routes are never added to backend application code. Field-error,
timeout, connection-failure and delayed-response recovery scenarios use controlled frontend
responses and are distinguished from actual estimation checks. Existing browser suites cover
Phase 2.1-2.3 and fixture demonstrations. No OpenAI requests or API charges are involved.

For manual verification against your running backend: create/open a project with a dataset,
choose New Run, set its columns/options and click Next. Confirm the persistent Review URL
and estimate, refresh, return to the workspace and reopen the Draft. Choose Back, edit the
configuration and submit. Confirm the run ID and run count are unchanged and the Review
matches the saved values. Start Run now explicitly starts backend execution (Phase 2.5). Use only the isolated fake-model helper for cost-free verification. Use the isolated helper for automated
or cost-free failure testing rather than changing development settings/data.

For a fresh offline draft-test environment, provision the public tokenizer resources once,
separately from the tests (these commands do not call any LLM provider):

```powershell
$env:TIKTOKEN_CACHE_DIR = "$PWD/.playwright-mcp/b4-token-cache"
.\text_lloom\.venv\Scripts\python.exe -c "import tiktoken; tiktoken.get_encoding('cl100k_base'); tiktoken.get_encoding('o200k_base')"
.\text_lloom\.venv\Scripts\python.exe -m nltk.downloader punkt_tab
```

From the repository root start the isolated helper with `--drafts`, wait for its ready
message, and start the production frontend on 3001 with `LLOOM_API_BASE_URL` set to
`http://127.0.0.1:8001` as described above. From `lloom_web`, run
`node tests/run-browser.mjs --drafts` using the documented Playwright setup. This covers
create -> Review -> refresh -> workspace -> reopen -> edit, checks the same ID and one
run, and compares displayed costs with actual FastAPI responses. Null/zero pricing and
non-Draft cases are explicitly seeded through helper-only test routes; failure recovery
and late-response cases use controlled frontend responses. A controlled backend read
failure also verifies the Next.js 16 `retry()` boundary refetches after recovery.
The helper blocks external requests and downloads during the test itself.

Relevant offline backend regressions (same cache/offline-plugin setup as above):

```powershell
.\text_lloom\.venv\Scripts\python.exe -m pytest -p offline lloom_api/tests/test_runs.py lloom_api/tests/test_projects.py lloom_api/tests/test_settings.py text_lloom/tests/test_a2_cost_estimates.py -q
```

Manual verification: create a project with a text dataset, open New Run, choose columns
and a target count, then Next. Copy the persistent Review URL and refresh it. Return to
the workspace, reopen its Draft row, choose Back, edit the target count/columns, and Next.
Confirm the run ID and workspace run count are unchanged and Review shows saved values.
Do not start execution with real credentials during this PR review. If model configuration is missing, use the labelled Model
Settings new-tab link, configure it, then retry without re-entering the form. No draft
creation or estimation step makes an LLM request. Use fake models for execution verification.

## Execution integration (Phase 2.5)

Review starts a real Draft only on an explicit click. Persistent Progress is
`/projects/[projectId]/runs/[runId]/progress` and works on refresh/direct access.
Workspace actions are Draft → Review; all other statuses → Progress (Completed → summary).
Opening a link, prefetching, and polling never start execution. Project links disable
prefetch because project reads update `lastOpened`. Workspace activation refresh is retained.

Three scoped routes use the server-only client: GET the owned run, POST start, and POST
cancel at `/api/projects/[projectId]/runs/[runId]`. Mutation bodies contain only
`{intent: "start" | "retry" | "cancel", expectedJobId: string | null}`. The handler checks
ownership, current attempt and eligible status, then forwards a **bodyless** backend POST.
These checks supplement the backend's atomic lifecycle claim; they are not idempotency keys.
Backend reads/mutations time out after 10 seconds; browser requests after 15 seconds.
No execution mutation is automatically retried.

`useRunExecution` owns one local `ExecutionController`, separate from the fixture provider.
It reads immediately, then waits two seconds after each successful active read, or five
seconds after a transient failure. Only GET run detail is polled, using `latestJob`.
Requests never overlap; mutation epochs invalidate older responses. Leaving aborts browser
requests and timers without cancelling backend work. Hidden pages pause reads; visibility
and focus refresh status. Terminal snapshots stop regular polling. A connection failure
keeps the last valid snapshot and never turns the run into Failed.

Lost mutation responses trigger an authoritative read, comparing status and latest job ID
with the pre-request snapshot. Unchanged status cannot prove rejection: Check Status remains
available. Only a separate explicit choice enables another request; it does not send one.
A delayed request may still be accepted. Cancellation acknowledgement is local to the view
until the backend confirms Cancelled; refreshing cannot restore an unexposed cancellation
flag. Completion may win a late cancellation. Retry requires confirmation and restarts
generation/scoring on the same run ID with a new job and effective settings, not a checkpoint.

Stages retain the existing presentation, but only the current reported stage is active.
Review maps to Synthesize; stages can repeat. Generation operations and scoring concepts
have distinct counters. No overall percentage, stage history, duration, round or ETA is
inferred. Missing progress is indeterminate. Costs come exclusively from run detail, preserve
null versus zero, and label actual cost as reported successful-execution cost. Failed and
cancelled attempts may incur additional unrecorded charges. Last recorded execution model
can refer to the prior attempt while a retry is Pending. No global model substitution occurs.
Phase 2.6 enables real View Results; fixture execution/results remain available.

### Credential boundary and backend follow-up

Run/job DTOs are explicitly constructed on the server. Recognized safe failure categories
map to fixed messages; unknown exception text is replaced with generic actionable guidance.
Both initial page props and scoped polling/cancellation responses use this boundary. Raw
backend retrieval errors are discarded before Next.js can log a thrown payload. No raw
provider exceptions are forwarded or logged by the execution frontend.

**Backend hardening (#52):** execution failures now use fixed trusted messages before
logging/persistence and again during FastAPI serialization, including legacy job errors.
The frontend retains its independent server-side allowlist for page props and polling.
Historical database records and external logs are not rewritten. Verification remains offline
with fake providers; see `lloom_api/README.md` for the security contract. Other retained limitations: cooperative cancellation without a persisted
public flag, settings changes between estimates/attempts, stale estimates, failed-attempt
cost omissions, hardcoded provider metadata, restart-interrupted jobs becoming Failed,
no overall progress/timing, and no old-schema migration. Existing Phase 2.4 limitations
remain. Phase 2.6 accepts absent results/grouping provenance fields.

### Offline verification

No new dependencies. Node tests include deterministic fake-timer controller races,
contracts, ownership/status guards, duplicate prevention, nullable/zero costs and synthetic
sensitive-error serialization. Browser tests use the existing documented Playwright
installation (`PLAYWRIGHT_MODULE` may point at it). Provision tokenizer resources separately
as above. From repository root:

```powershell
.\text_lloom\.venv\Scripts\python.exe lloom_web/tests/settings_backend.py --execution --drafts
```

Wait for readiness on 8001. This clears provider environment variables **only in the helper
process**, creates a temporary database, blocks outbound provider transports/downloads, and
reuses B4.2 fake generation/scoring operations. The normal settings resolver constructs only
dummy clients; execution makes no completion requests. Test-only asynchronous gates wrap
operations while the actual JobManager and SQLite lifecycle remain authoritative.
The separate `--drafts` mode also provides stored-state fixtures for draft-only tests;
the execution suite never uses those endpoints. Gate timeouts and shutdown release prevent
hanging worker teardown. Stop the helper after testing to remove its temporary DB.

Build/start Next on 3001 with `LLOOM_API_BASE_URL=http://127.0.0.1:8001`, then from `lloom_web`:

```powershell
npm test
node tests/run-browser.mjs --execution
node tests/run-browser.mjs --fixtures
node tests/run-browser.mjs --drafts
node tests/run-browser.mjs --live
node tests/run-browser.mjs
npm run check
npm run build
git diff --check
```

Execution browser tests use real isolated FastAPI transitions for starting, refreshing,
reopening, completion, Pending/Running cancellation, late cancellation, failure and same-ID
retry, costs/model snapshots, missing settings, ownership and safe SSR/poll DTOs. Explicit
frontend interceptions test polling outages and lost responses after actual acceptance.
Dummy successful costs come from fake operations, never claimed as measured spending.

Offline backend/library regressions (repository root, using the existing pytest plugin):

```powershell
$env:PYTHONPATH = "$PWD/lloom_api/tests"
$env:TIKTOKEN_CACHE_DIR = "$PWD/.playwright-mcp/b4-token-cache"
.\text_lloom\.venv\Scripts\python.exe -m pytest -p offline lloom_api/tests text_lloom/tests/test_a4_progress.py text_lloom/tests/test_llm.py text_lloom/tests/test_a2_cost_estimates.py text_lloom/tests/test_review_fixes.py -q
```

For interactive cost-free review, use only this helper, save `dummy-only` in Model Settings,
create a project/draft and start from Review. Hold an operation with POST
`http://127.0.0.1:8001/__test__/execution?hold=distill` before starting, refresh/reopen Progress,
request cancellation, then POST `/__test__/release`. Configure `?fail=true` for a synthetic
failure and confirm Retry. `?hold=finish` demonstrates completion winning late cancellation.
These helper endpoints do not exist in the real backend. POST `/__test__/shutdown` for graceful
helper shutdown (releases gates, stops the worker and removes its temporary DB); stop Next too.

## Results integration (Phase 2.6)

The complete real workflow is Home → upload project → configure/save draft → explicitly
start → Progress → View Results → Concept Details → Document Details → export. Completed
workspace rows provide both View Results and Execution Summary. Results links never start
or retry execution. All other run statuses retain their Phase 2.5 actions.

`src/lib/api/results.ts` is server-only. It verifies project ownership and Completed status
through run detail, then validates `GET /runs/{id}/results` with `results-contract.ts`.
Duplicate document IDs, concept IDs, score pairs, and invalid score references produce an
actionable result-data error instead of silently overwriting associations. Unknown IDs use
not-found handling; HTTP 409 is unavailable results, distinct from backend/transport failure.
Unknown document query selections keep the table visible beneath an unavailable modal.
No real failure falls back to fixtures, exposes raw backend errors, or logs raw payloads.

The results-scoped layout shares a single collection through `ResultsProvider`, using
separate backend and fixture resolvers. Direct visits and refreshes use `no-store`.
Explorer/concept navigation reuses the completed collection in the layout; query-only
navigation uses native history and causes no backend retrieval. Document Details uses
the same data. The provider serializes results once, not once per child view. The existing
explicit demo projects retain their fixture/simulation provider and their existing URLs.
No provenance is invented: the real response omits both fixture provenance fields.

Shared types, selectors, indexing, and metadata formatting live in `src/lib/results/`.
The fixture type module re-exports them for compatibility. Indexes are cached by immutable
collection identity with weak keys, reference original records, and are released with the
collection. Concept/document/score lookups and counts are built once; filters and modals
do not repeatedly scan all score records. Tables retain five-row pagination.

### Interpretation

- Matches have known scores meeting the response's `matchThreshold` (currently 1).
- Non-matches have known scores below it, including valid zero scores.
- Unscored contains null scores and absent score pairs. No fake records are generated;
  supplied rationale/evidence remain available, and unavailable scores display as such.
- Confirmed prevalence is matches / all analyzed result documents, including documents
  with unknown scores in the denominator. Coverage displays known scores / analyzed
  documents. A completely unscored concept says No successful scores rather than implying
  a confirmed zero-match conclusion. Empty collections avoid division by zero.
- Concepts overlap. Outliers require a known score for every active concept and no match.
  Incomplete scoring never makes an Outlier; no active concepts produces an empty state.
- Matrix bubbles encode confirmed match counts by area. Slices use backend boundaries
  (`lowerExclusive < value <= upperInclusive`), exact categories, and null/absent metadata
  for Missing. All Documents is always available; no replacement bins are created.
- Boolean numeric groupings, reserved All Documents ID conflicts, and misleading Missing
  slices without missing values are marked unsupported without blocking other groupings.
- Metadata preserves zero, false, empty strings, null, arrays and objects; structured values
  display as escaped JSON. Text, descriptions, criteria, rationale and evidence render as
  untrusted text, never HTML. Multiline text remains intact. Evidence stays in separate
  excerpts; it does not rewrite or force highlighting into the original document.

Run configuration, nullable costs and last recorded model come from `GET /runs/{id}`.
Explorer includes a compact saved-configuration disclosure and Execution Summary link.
Reported successful-execution cost may exclude previous failed/cancelled charges. Current
global model settings are never substituted for historical metadata.

### Exports

Only an explicit button click requests
`GET /api/projects/{projectId}/runs/{runId}/export?format=csv|json`. The scoped handler checks
ownership and status, forwards the backend request, validates content type/attachment name,
and streams the body unchanged. No internal backend URL enters browser props. Failures
have sanitized JSON without attachment headers and are never downloaded as result files.
Duplicate clicks are guarded synchronously. No automatic export retry occurs.

Exports cover **whole-run concept summaries**, regardless of grouping, search, slice or
table filters. CSV uses `export_df()` columns `concept`, `criteria`, `summary`, `rep_examples`,
`prevalence`, `n_matches`, `highlights`; JSON uses `export_json()` concept summaries including
`criteria` and `n`. Neither is the complete documents/scores `/results` response. Successful
types/names are `text/csv`, `application/json`, and `run-{runId}.csv|json`. The backend creates
its export in memory; Next avoids another full buffer. Browser Blob buffering is retained
for reliable error handling/downloads and consumes memory proportional to file size.
The export timeout is 60 seconds upstream and 75 seconds in the browser. Fixture exports
are not invented; the explicit demos retain their existing behavior.

### Retained backend limitations

The frontend cannot repair these without changing the contract/library:

- Nested object/array metadata can raise during backend grouping before results serialize.
- Grouping behavior depends on pandas dtypes: some mixed/missing categorical columns are
  omitted; booleans can unexpectedly produce numeric bins; constant numbers can produce
  misleading Missing slices. The frontend does not invent corrected groupings.
- Duplicate selected document IDs can make associations ambiguous; results are rejected.
- Selecting the same text and ID column can create duplicate internal columns and make
  CSV export fail. The frontend never rewrites the saved configuration to hide that error.
- Incomplete score tables can fail export. CSV omits zero-match concepts while JSON includes
  active concepts. Library export paths still perform their own Unicode conversion and
  representative-highlight selection; exported bytes are not repaired by the frontend.
  Verification reproduced a header-only native CSV for non-ASCII document IDs despite
  positive `/results` matches. This conditional export-content defect needs a backend/library
  fix; successful forwarding/download does not certify native export semantics.
- Complete result collections are unpickled and returned without server pagination or
  filtering. Large payload transfer, initial validation/indexing, and initial matrix
  aggregation remain costs even though subsequent filtering is indexed.
- Backend error sanitization is covered by #52; historical records/log archives are not
  deleted. Model-provider metadata and cost-accounting limitations remain separate follow-ups.
  Automated execution verification continues to use isolated fake providers only.

### Reproducible offline verification

Use the existing virtualenv/tokenizer cache setup above. Never point execution verification
at the development database or real credentials. From repository root:

```powershell
.\text_lloom\.venv\Scripts\python.exe lloom_web/tests/settings_backend.py --results --drafts
```

Wait for readiness on 8001. `--results` implies fake execution and uses actual JobManager
transitions, SQLite persistence and B10 endpoints. It extends only test operations with
Delivery/Food overlap, a zero-match concept, null scores, unsafe-looking text and metadata.
Helper-only edge fixtures modify completed test sessions for absent scores, duplicate IDs,
and empty collections; they do not fabricate job transitions. All provider requests and
implicit tokenizer downloads remain blocked. Ordinary `--execution` still uses B4.2 fakes.

Build/start Next on 3001 with `LLOOM_API_BASE_URL=http://127.0.0.1:8001`. From `lloom_web`:

```powershell
npm test
node tests/results-performance.mjs
node tests/run-browser.mjs --results
node tests/run-browser.mjs --execution
node tests/run-browser.mjs --drafts
node tests/run-browser.mjs --live
node tests/run-browser.mjs --fixtures
node tests/run-browser.mjs
npm run check
npm run build
git diff --check
```

`PLAYWRIGHT_MODULE` may point to an existing Playwright package as documented above; no
application dependency or browser download is added. The results suite compares native
B10 JSON/CSV with scoped responses and real UI downloads, checks persistence, opaque IDs,
filters/pagination, modal history, coverage, unsupported grouping controls, ownership,
backend availability, export errors, and desktop/mobile overflow. Controlled frontend
export failures are explicitly separate from successful native backend exports.

The performance script exercises the actual contract/selectors with 10,000 documents,
20 concepts and 200,000 scores, printing environment, payload size, validation/index time,
matrix time, warm filter/sort timings and heap usage. It measures Node execution, not browser
frame time or real network latency; retain this distinction when comparing measurements.

One measured run on Windows, Node 22.13.1, AMD Ryzen 7 6800H: 19.57 MiB JSON,
392 ms validation plus indexing, 165 ms initial six-column matrix, 3.2 ms median / 5.2 ms
maximum warm filter-and-sort across 20 iterations. Observed Node heap was 107 MiB, including
the raw and validated benchmark collections and loader. Initial collection processing and
payload size remain the bottlenecks; warm interactions avoid full-score scans. Rerun the
script for measurements on another machine rather than treating these as performance limits.

For manual offline review, save `dummy-only` in Model Settings. Upload a dataset with ID,
text, numeric and category columns, explicitly choose the text column, create/start a draft,
then follow View Results. Check coverage, matrix slices, Unscored and document metadata.
Copy/refresh Explorer, concept and modal URLs; use Back/Forward, export both formats, and
reopen from the workspace. POST `/__test__/shutdown` to stop the helper gracefully and remove
its temporary DB; stop the temporary Next server too.
