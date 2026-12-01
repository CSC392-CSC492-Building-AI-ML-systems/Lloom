# LLooM Web architecture and contracts

Current implementation reference, consolidated from frontend integration phases 2.1-2.6,
W1–W9 and issue #52. Start with the [LLooM Web README](../lloom_web/README.md); the root
README documents the original Python library and notebooks. [Testing](testing.md) owns
verification commands; [limitations](known-limitations.md) owns unresolved defects. Original
D1.1/D1.2 documents remain historical planning references, not current API schemas.

## Components and sources of truth

| Location | Role |
|---|---|
| `lloom_web/src/lib/api/` | Server-only native-fetch client; typed validation and sanitized API boundaries |
| `lloom_web/src/app/api/` | Narrow project/settings/run mutation, polling and export handlers; no general proxy |
| `lloom_web/src/app/projects/[projectId]/project-data.ts` | Central fixture/backend project resolution |
| `lloom_web/src/lib/results/` | Source-independent types, indexes, selectors and metadata formatting |
| `lloom_web/src/fixtures/` | Explicit fictional projects/results and separate illustrative costs/model labels |
| `lloom_api/app/` | FastAPI projects, settings, runs, jobs, results and SQLite helpers |
| `text_lloom/src/text_lloom/` | Generation, synchronous embeddings, scoring, session/export and safe diagnostics |

Native fetch reads use no-store. Home/settings/workspace refresh on activation; project
navigation disables prefetch because project-detail reads update `lastOpened`. The Projects
dashboard keeps backend last-opened ordering and filters its already-retrieved summaries in the
browser by case-insensitive name/description substring. Search state is shared by desktop and
mobile controls, whitespace is empty, and fixture projects are never mixed with authenticated
summaries. Last-opened labels are formatted at the server boundary so the searchable client list
hydrates consistently. Project runs retain backend ordering. Home does not poll continuously.
Backend 404 means not-found; transport/server errors must not select fixtures.

Explicit project IDs `1`, `2`, `3` and `fixture-project` use fixtures. Real UUID projects bypass
`ProjectRunProvider` simulation. Fixture execution remains in-memory; historical fixture costs
come from `getFixtureRunCosts`, separate from project-run summaries. Real costs come only from
run detail. No backend integration failure silently substitutes simulated data.

## Projects and upload validation

`GET /projects` returns recent `{id,name,lastOpened}` rows. `POST /projects` takes multipart
`name`, `description` and repeated `files` fields. `GET /projects/{id}` returns metadata,
datasets (columns, text columns, row count, sample rows), and run summaries.
Uploads must contain rows and at least one backend-recognized text column.

Browser and drag/drop selection share a worker-backed queue. CSV uses Papa Parse with quoted,
escaped and multiline fields and 256 KiB chunks; JSON uses a complete in-worker parse of an
array of records. Statuses are Validating/Valid/Error; invalid selections remain visible.
One worker runs at a time; removal, clear, dialog close and unmount clean it up. Stale results
cannot resurrect files. Submission requires valid fields/files and no pending operation.

Client validation prioritizes avoiding false rejection over exact pandas parity. Numeric,
boolean and missing-only datasets are rejected where unambiguous; ambiguous inference defers
to backend validation. Named JSON dates, encodings, extreme numbers, nonstandard constants and
permissive CSV parsing can differ. **Valid means client checks passed, not backend acceptance.**
Uploads buffer request/file content and are bounded by configurable W9 file, request, file-count,
dataset-row, column, per-document-text, and aggregate-selected-text limits. Compose defaults are
listed in `.env.production.example`; see [deployment configuration](../deploy/README.md#w9-resource-and-rate-limits).
Form/files survive failures.
Uniquely attributable filename errors attach to that file; ambiguous/unattributed errors remain
at form level without blocking retry permanently. Fixture Add Dataset validates locally but
does not save; authenticated real projects use the dataset-management API for upload, preview,
additional uploads, and deletion. See [dataset management](dataset-management.md).

## Settings and models

The [backend README](../lloom_api/README.md#configuration-and-provider-switching) is the
canonical precedence/switching guide. UI saves support OpenAI only; developer compatible
endpoints are read-only. Frontend selections are the supported subset `default`, `gpt-4o`,
`gpt-4o-mini`, centralized in `src/fixtures/models.ts`. Legacy saved names can still be displayed
without silent replacement. Python's larger registry is not an availability guarantee.

`GET /settings/models`: `{provider,model,hasKey,credentialSource,baseUrl?}`; no credential is returned. `credentialSource` is `saved`, `development`, or `none`.
`PUT /settings/models`: `{provider:"openai",model,apiKey?}`; blank preserves only a stored UI key.
`POST /settings/models/test`: same optional body, or absent/null for effective configuration.
An empty object is invalid. Unsaved testing never persists; saving/testing are independent.
Provider test failure is HTTP 200 `{ok:false,error:<safe text>}`; configuration/body errors
are 400/422. The probe is one tiny chat call, not embedding or pipeline validation.

`ModelSettingsForm` keeps local editable state, clears stale test feedback on edits, uses
bodyless testing for unchanged effective values, and clears/remasks the key after saving.
No browser storage or URLs contain keys. Failed saves retain inputs. Model clients are fresh
per operation; owned async clients close in the same event loop, including failures. Zero-arg
injected factories/clients keep ownership unless a cleanup callback is explicitly supplied.

W7 Account Settings uses `/auth/me` for read-only identity data, links to the existing model
settings form, and displays whether the effective configuration comes from a saved account
credential, explicit local developer environment, or no credential. `DELETE /settings/models`
clears the current user's saved credential; `DELETE /auth/account` transactionally removes that
account and all owned resources, revokes every session, and clears auth cookies. See
[Account Settings](account-settings.md) for contracts, re-registration behavior, and deletion
limitations.

Model migration needs separately verified context/input limits, tokenizer support, pricing,
account rate limits, request parameters and output parsing. Chat Completions support alone
is insufficient: temperature and output-token parameters vary by model, and current pricing
structures may exceed the two-price tuple. Check [official deprecations](https://developers.openai.com/api/docs/deprecations)
rather than relying on dated replacement-model claims. No migration is implied by these docs.

## Drafts, execution and costs

Canonical real routes:

- `/projects/{projectId}/runs/new`
- `/projects/{projectId}/runs/{runId}/review`
- `/projects/{projectId}/runs/{runId}/edit`
- `/projects/{projectId}/runs/{runId}/progress`

Local configuration is unsaved editor state. Explicit submission creates one draft via
`POST /projects/{projectId}/runs`; success uses router.replace to its Review URL. Editing sends
the complete configuration via `PATCH /runs/{runId}` and retains the ID. Ownership and Draft
status are checked; refresh/direct links reload persisted configuration. No automatic deletion.

Run configuration: `datasetId`, `textColumn`, `documentIdColumn` (blank means automatic),
`targetConcepts` (positive integer/string), `seedPhrase`, `synthesisRounds` (1/2/3),
`automaticReview` (boolean); creation also accepts optional `name`.
`GET /runs/{id}` returns IDs/name/date/status/configuration, nullable `estimatedCost`,
`actualCost` (spend of every attempt, set once the run is Completed, Failed or Cancelled),
`{provider,model}` execution metadata, and nullable `latestJob`.
Job shape: `{id,status,step,done,total,error}`. Project summaries do not supply authoritative costs.

Errors preserve meaningful statuses: 400 model configuration, 404 missing/ownership mismatch,
409 lifecycle/results availability, 415 ZIP, 422 invalid inputs. Unlike the early D1.2 prose,
`detail` is not always a string: draft validation can return a known-field map or Pydantic
validation array. The frontend preserves recognized field errors and discards raw payloads.
Unexpected failures use fixed safe 500 details; never display arbitrary `detail` directly.

Draft estimates construct a session but do not make provider calls; local tokenizer resources
are needed. Create/PATCH have a 60-second upstream timeout and 70-second browser allowance.
Inputs survive failure. No mutation retries automatically. An ambiguous POST might already
have created a draft: check the workspace before another explicit submission.

`POST /runs/{id}/start` is bodyless, returns `{jobId}`, and accepts Draft/Failed/Cancelled.
`POST /runs/{id}/cancel` is bodyless and returns job metadata. Scoped Next start/cancel handlers
accept `{intent:"start"|"retry"|"cancel",expectedJobId:string|null}`, verify ownership/attempt,
then forward bodylessly. Execution reads/mutations use 10-second upstream/15-second browser
bounds. Disabled controls plus synchronous guards prevent duplicate clicks; backend claims
are atomic. Lost responses require authoritative status/job-ID checking; an unchanged status
does not prove rejection. Aborting a browser request does not cancel server processing.

The single-worker JobManager transitions Pending -> Running -> Completed/Failed/Cancelled.
Success saves the session and final status transactionally; failure/cancellation leave the
saved draft session intact. Pending cancellation is immediate; Running cancellation is
cooperative at progress callbacks. Completion may win a late cancellation. Explicit retry
restarts all generation/scoring on the same run with a new job and current effective models.
Startup marks interrupted active jobs Failed; there is no automatic resume/retry.

`ExecutionController`/`useRunExecution` are separate from fixture simulation. Poll only run
detail/latestJob, immediately then 2 seconds after success or 5 after a transient failure.
One request at a time; epochs/abort cleanup reject stale responses. Hidden pages pause;
visibility/focus refresh; terminal snapshots stop regular polling. Poll failures retain the
last snapshot and do not mark execution Failed. Review maps to Synthesize; repeated stages
and generation-operation versus scoring-concept counters do not imply an overall percentage,
history, elapsed time, rounds or ETA. Cancellation-request acknowledgement is local only.

| Status | Workspace action |
|---|---|
| Draft | Review, then edit/start explicitly |
| Pending / Running | Progress |
| Failed / Cancelled | Progress, with explicit retry |
| Completed | View Results and Execution Summary |

Costs preserve null versus zero. Actual cost reports successful execution only and can omit
failed/cancelled charges. Last recorded model can be stale while retry is Pending. Current
settings are never substituted for historical execution metadata.

## Results, grouping and export

`GET /runs/{id}/results` requires Completed plus a saved session (404 missing, 409 unavailable).
It returns `projectId`, `runId`, `datasetId`, `textColumn`, `matchThreshold`, `concepts`,
`documents`, `scores`, and `groupings`, without server filtering/pagination. Concepts provide
IDs/name/description/inclusionCriteria/exampleDocumentIds; documents provide ID/text/JSON
metadata; scores provide conceptId/documentId/nullable score/rationale/evidence. Real provenance
fields remain absent and optional. IDs are opaque strings with exact membership checks.
Duplicate IDs, score pairs and invalid references produce a safe result-data error.

The results layout resolves fixture/backend sources into one `ResultsProvider`. Server reads
are request-memoized; direct visits/refresh are fresh. Shared layout/query-only history navigation
reuses the collection without serializing/fetching a copy per view. Weak identity-keyed indexes
build document/concept/score lookups once; tables paginate five rows. Unknown concepts are
not-found; invalid document query selections retain context beneath an unavailable modal.

- Matches: known score >= backend threshold (currently 1). Non-matches: known score below it.
- Unscored: null or absent score pair, shown Unavailable, never zero. Keep supplied evidence.
- Confirmed prevalence: matches / all analyzed result documents, with known-score coverage.
  Completely unscored concepts are distinct from confirmed zero-match concepts.
- Concepts overlap. Outliers require known scores for every active concept and no matches;
  incomplete scoring is excluded. No active concepts gives an empty state, not all Outliers.
- Outlier Details is a derived document list at the results route, filtered by the selected
  backend/fixture grouping slice. It reuses the existing document-details dialog without
  inventing a concept, rationale or inclusion criteria. The `outliers=1`, `groupBy`, `slice`
  and `document` query state preserve direct navigation and browser history.
- Matrix bubble area encodes confirmed counts. Groupings/slices use backend definitions,
  numeric `(lowerExclusive,upperInclusive]` bounds, exact categories and missing membership.
  All Documents remains. Unsupported boolean bins or misleading slices are flagged, not repaired.
- Metadata keeps zero/false/empty/null/structured JSON. All content renders as text; evidence
  remains separate excerpts, not a forced substring-highlighting rewrite.

Results routes end in `/results`, `/results/concepts/{conceptId}`, and `?document={documentId}`.
Existing grouping/slice/view query parameters, context and Back/Forward are preserved.

Explicit exports use `/api/projects/{projectId}/runs/{runId}/export?format=csv|json`, checking
ownership/Completed before forwarding `GET /runs/{id}/export`. They are whole-run concept
summaries, unaffected by filters. CSV fields: concept/criteria/summary/rep_examples/prevalence/
n_matches/highlights; JSON uses concept summaries including criteria/n, not full score tables.
Backend bytes, `text/csv` or `application/json`, and `run-{id}.csv|json` filenames are preserved.
Next streams; the browser buffers a Blob for reliable error handling, using proportional memory.
Timeouts: 60 seconds upstream, 75 browser. Errors are safe JSON without download headers;
no reconstruction, automatic retries, or synthetic fixture exports.

## Security boundary

Issue #52's `text_lloom.errors` supplies fixed authentication/permission, rate/quota,
connection, timeout, model/endpoint unavailable, invalid-response, configuration and unexpected
failure messages. Classification uses recognized types/status, never provider exception text.
Model adapters retain retry eligibility; cooperative cancellation is distinct control flow.
Malformed JSON and scoring-ID diagnostics do not print payloads. Useful safe categories,
counts and trusted stages remain; successful dataset/result content is not redacted.

Context-local filters protect OpenAI/httpx/httpx2/httpcore during construction, async calls,
synchronous embeddings, session work and owned cleanup. Filters remain installed but inactive
outside protected contexts, preventing overlapping operations from removing protection.
Unrelated logs are not globally suppressed. Configure custom handlers before work; providers
that print or use unrelated loggers must implement their own safe diagnostic contract.

Job errors are safe before SQLite persistence and allowlisted again in job/run/cancel responses,
including legacy errors; unknown stages become null. No historical rows/archives are scrubbed.
Unexpected request failures are caught before raw ASGI traceback logging; startup/shutdown
errors also use safe exceptions. Next retains an independent allowlist for SSR and polling
DTOs; no raw error payloads/credentials are forwarded or logged. This is not authentication,
encrypted secret storage, or protection against arbitrary debug/crash-dump tooling.
