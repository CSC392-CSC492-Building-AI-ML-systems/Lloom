# LLooM Web: Application Completion and Deployment Plan

> **Current roadmap status (2026-12-01):** W1–W9 are complete and merged into `develop`; W9 is included in merge commit `8c9fcd1` (PR #74). W10A documentation, acceptance, and deployment handoff are complete and accepted. Automated tests, isolated mocked browser acceptance, and owner-confirmed manual UI inspection were recorded; unperformed manual checks were waived for W10A and are not claimed as passed. Three supplied screenshots are included in the Web README. W10B public deployment and live production acceptance remain pending, primarily delegated to another developer. No host is selected and no infrastructure is provisioned.

> **Historical plan:** The detailed phase descriptions below preserve the approved implementation plan and contemporaneous notes. References to pending W9 merge, pre-W9 limitations, or future implementation are historical and superseded by the status above and the current deployment, architecture, testing, and limitations documents.

Baseline refreshed for W9 on Nov 30, 2026. `origin/develop` was verified at W8 merge `e30e8ccfcbf40e57e6075624ff032ef039d30b6e`, including W8 CI corrections. W9 work was implemented on `feature/production-hardening` and merged in PR #74 at `8c9fcd1`.

W8 dashboard, project search, and settings layout manual acceptance passed. W8 completed-result verification was deferred because no completed analysis was available then; W10A exercised the completed-results interface in the mocked browser workflow and received owner-confirmed manual UI inspection. W9's specified manual Compose acceptance was waived and was not performed. See [W9 production hardening](w9-production-hardening.md) for controls, measurements and retained verification, and [testing and acceptance](testing.md) for the W10A record. W10B owns actual deployment and public live acceptance.

## 1. Verified baseline

### 1.1 Application architecture

- Next.js routes cover project creation/workspaces, run draft/review/edit/progress/results, project and run settings, and model settings (`lloom_web/src/app`). Server-side API handlers and clients live under `src/app/api` and `src/lib/api`.
- FastAPI assembles authentication, project, settings, run, result, job, and health endpoints in `lloom_api/app/main.py`. Next exposes selected same-origin operations; production should retain that public boundary.
- SQLite schema is initialized with ordered schema versions (`PRAGMA user_version`, currently 3) in `lloom_api/app/db.py`; it has users, sessions, owned projects, datasets, runs, jobs, per-user encrypted model settings, a credential key-check sentinel, and legacy credential quarantine.
- Dataset bytes are stored in SQLite `datasets.file_blob` (CSV/JSON source bytes). Run sessions are serialized into `runs.session_pickle` using Python pickle (`db.py`, `jobs.py`, `runs.py`). Therefore persistent application data is principally the SQLite database file. Backups must include the DB and be protected as sensitive data. Pickle must only be loaded from a trusted, access-controlled DB.
- Jobs run in-process via `JobManager`; startup fails jobs interrupted by server shutdown. Compose should start one API process initially. Do not add a broker until measurements require it.
- Model settings support OpenAI through the UI/backend; local Ollama/developer provider support exists and is documented in `lloom_api/LOCAL_MODELS.md`. Hosted users never fall back to operator credentials or local developer configuration.
- `internal_docs/web-architecture.md` documents API shapes, fixture resolution, results and exports. `internal_docs/testing.md` documents offline testing.
- Fixture examples are explicit: project IDs `1`, `2`, `3`, `fixture-project`, fixture workspace and simulated runs/results. Backend failures do not fall back to fixtures. Preserve that boundary; production must gate fixtures from real account mutations.
- W8 completes Help/About navigation and Outlier Details, removes the unsupported Advanced Model Settings tab and project import controls, and adds client-side dashboard search. Do not remove analysis CSV/JSON exports or automatic concept review/selection.

### 1.2 F1-F6 integration status

F1-F6 are integrated in the current `develop` baseline. Merge history includes F1 (#60), F2 (#62), F3, F4 (#67), F5 (#63), and F6 (#66). Current code contains F4 row validation and F6 failed-run behavior. Earlier pre-merge findings retained in historical phase notes below are not evidence of the current branch state.

W7 touches `lloom_api/app/auth.py`, `settings.py`, and `db.py`; resource concurrency protections in `projects.py`, `runs.py`, and `jobs.py` must remain intact.

## 2. Architectural decisions

- **Hosting/deployment:** one conventional VPS, Docker Compose, Caddy TLS, Next.js public, FastAPI private on the Compose network. Keep local non-Docker development.
- **Database:** SQLite with versioned migrations. Production starts with an empty database; no development data is migrated to production. Local upgrades must preserve existing data and never silently reset it or assign ownership. Provide backup/restore and migration rollback guidance.
- **Authentication:** Google OAuth/OIDC managed by FastAPI, with server-side sessions. Prefer one authentication authority: Next.js forwards the browser’s session cookie to FastAPI for validation on each backend request. FastAPI remains responsible for identity and authorization. Do not add a second signed identity assertion unless deployment/testing demonstrates a concrete reason (for example, a required service boundary where cookies cannot safely be forwarded). If needed, use a narrowly scoped, short-lived assertion and document why.
- **CSRF:** use secure, HTTP-only, SameSite cookies; validate OAuth state and OIDC nonce; protect cookie-authenticated mutations with CSRF tokens and Origin checks. SameSite is defense in depth, not the only CSRF control. Keep API calls same-origin through Next handlers.
- **Identity:** key local accounts by Google `sub`, not email. First successful login provisions a local user.
- **Credentials:** per-user OpenAI settings. Encrypt credentials at rest using a host-held key, redact in responses/logs, provide explicit clear. Hosted mode permits only configured user credentials. Developer environment credentials and Ollama remain available in explicit local/development mode only.
- **Data ownership:** authorize every project/dataset/run/job/result/export/settings access in FastAPI. Never accept user identity from browser request fields.
- **Development auth:** offline tests inject a fake session/user dependency. An optional local bypass must require an explicit development-only flag and fail closed when production mode is set; startup should reject contradictory production and bypass configuration. No real Google calls in ordinary tests.
- **Jobs:** in-process execution with explicit global and per-user concurrency limits; restart marks interrupted runs failed and offers retry.

## 3. Phases and PR boundaries

Effort: S (small), M (medium), L (large). Branch suggestions are illustrative; implementation begins only after plan approval.

### Phase 0 — Baseline and coordination

- **Objective:** verify refreshed `develop`, W6 integration, F1-F6 integration, worktree, and API contracts immediately before feature work.
- **Changes:** none required. Confirm migration tooling and session-cookie forwarding behavior in deployed Next/FastAPI topology.
- **Tests/acceptance:** record clean baseline; run existing offline suite; agree on sequencing and endpoint compatibility.
- **Dependencies/security:** precedes all implementation. No auth bypass in production.
- **PR/effort:** no app PR; S.

### Phase 1 — W1 deployment skeleton and migration foundation

- **Approach:** add Dockerfiles, Compose, Caddy, health checks, internal-only FastAPI networking, persistent SQLite path, production environment template, and local development instructions. Add ordered/versioned migrations with schema version tracking. Production initializes empty; local migration preserves data and fails visibly on unsupported schema.
- **Storage:** confirmed dataset source bytes and serialized sessions currently live in SQLite. Keep one persistent DB volume. Verify actual DB path, WAL/journal behavior, upload buffering/temp files, and pickle/session size before finalizing backup/snapshot procedure. Test a consistent DB backup and restore; include encryption key backup separately.
- **Jobs:** one API worker; set bounded job concurrency and restart recovery expectations.
- **Files:** new root/API/web Dockerfiles, `compose.yaml`, Caddy config, `.dockerignore`, migration module and deployment docs; `lloom_api/app/db.py`, settings.
- **Tests/acceptance:** Compose build/start, private API port, health checks, persistent DB after recreation, migration on populated local test DB without data loss, backup/restore drill, non-Docker developer workflow.
- **Security:** secrets only at runtime; no public FastAPI port; pinned/reviewed images.
- **Dependencies/conflicts:** migration mechanism precedes W3 schema work; avoid overlapping `db.py` changes.
- **PR:** `deploy-compose-migrations`; M.

### Phase 2 — W2 Google authentication and session foundation

- **Backend/API:** FastAPI OAuth authorization-code flow using Authlib (appropriate for current FastAPI boundary); `GET /auth/google/start`, callback, `GET /auth/me`, `POST /auth/logout`. Validate state, nonce, issuer, audience and signature; create user by Google `sub`; server-side opaque session with expiry, rotation, revocation.
- **Frontend:** coherent sign-in screen and server-side protected route handling. Next API handlers forward the session cookie to FastAPI and preserve safe status/body contracts; no identity authority in Next.
- **Security:** secure/HTTP-only/SameSite cookies, CSRF token and Origin validation for mutations, safe return URLs, no tokens in browser storage/logs.
- **Testing:** mock OIDC discovery/token/userinfo; test replay, state/nonce failures, expiry, revocation/logout, cookie attributes, anonymous rejection. Test dependency override supports offline suite. Any dev bypass requires explicit flag plus production fail-closed assertion.
- **Files:** `lloom_api/app/main.py` or new auth router, migrations, web middleware/layout and sign-in route, API proxy/client.
- **Acceptance:** Google first login provisions account; subsequent login identifies same subject; logout invalidates session; private routes reject anonymous requests; no live Google required for CI.
- **Dependencies/PR:** after Phase 1; `auth-google-sessions`; M.

### Phase 3 - W3 ownership and credential isolation (merged, PR #68)

- **Database:** migration 3 adds nullable project ownership; dataset, run, job, result, and export access inherits ownership through project relationships. It adds same-project run/dataset integrity triggers, encrypted per-user model settings, a credential key-check sentinel, and encrypted quarantine for legacy global credentials. Legacy projects remain unowned until explicit local CLI adoption. Migration stops on inconsistent legacy relationships without rewriting them.
- **Authorization:** project creation derives the owner only from the authenticated session. All project/run/job/results/export queries and mutations are owner-scoped and return consistent 404s for inaccessible records. Checks precede serialized-session loading, provider construction, and background execution. Next forwards session cookies; FastAPI remains the authorization authority.
- **Credential security:** AES-256-GCM credentials use user/context-bound associated data and a persistent 32-byte base64url key supplied by `MODEL_CREDENTIAL_ENCRYPTION_KEY`. Missing, malformed, or incorrect keys fail closed. Hosted Google users cannot fall back to operator or developer credentials. Environment/Ollama fallback remains restricted to explicitly enabled local development auth.
- **Background execution:** owner identity comes from persisted run/project relationships, not the initiating session. Each job retains an in-memory model configuration snapshot; retries resolve the owner's current settings.
- **Legacy operations:** the local-only adoption CLI requires explicit IDs and verified-backup confirmation; project and quarantined credential adoption are separate operations. Historical backups, WAL files, and freed SQLite pages may still retain pre-migration plaintext credentials.
- **Tests/acceptance:** 373 backend/LLooM tests passed in Docker; 40 frontend tests passed; frontend lint/typecheck/format/build passed. Manual two-account ownership and settings acceptance passed. Docker persistence, backup/restore, wrong-key rejection, and logout checks passed. No live Google calls or paid provider requests were used for automated tests.
- **Scope boundary:** account deletion and credential clearing remain W7 work. W3 does not add user-facing management pages.
- **Files:** migration/database helpers, credentials module, local adoption CLI, resource routers/job manager/settings, tests, environment templates, and deployment/API documentation.
- **Dependencies/conflicts:** F4 PR #67 and F6 PR #66 are merged; W3 is merged as PR #68.
- **Acceptance/PR:** no cross-account access or credential fallback/leak; legacy resources remain inaccessible until adopted; manual acceptance passed. Branch `feature/user-resource-isolation`; merged as PR #68.

### Phase 4 - W4 Project Settings (merged, PR #69)

- **Status:** Implemented on `feature/project-settings`; all 11 manual acceptance checks passed; merged as PR #69.
- **API:** Authenticated, CSRF-protected `PATCH /projects/{id}` validates and normalizes name/description, and `DELETE /projects/{id}` removes jobs, runs, datasets, and project rows transactionally. Missing or foreign projects return 404; Pending/Running work returns 409.
- **Concurrency and ownership:** Project ownership is checked under `BEGIN IMMEDIATE`. Deletion serializes with run start; deletion-first prevents work submission, while start-first leaves active work protected. Draft creation/update revalidate ownership and dataset associations after estimation and before writing.
- **UI:** Dedicated settings page edits name/description, shows creation/last-opened dates and dataset/run counts, preserves unsaved edits after failed saves, requires the persisted project name for deletion, and returns to the dashboard after deletion. Fixture projects remain read-only.
- **Verification:** 387 backend/LLooM regression tests passed; final focused project-settings/authentication tests passed (34); 44 frontend tests and frontend lint/typecheck/format checks passed; production frontend and Docker images built. Docker smoke verified authenticated BFF update/delete and persistence across API container recreation. Its multipart upload harness was incomplete; project creation through upload was verified in all 11 manual acceptance checks.
- **Deletion limitation:** Deletion removes records from the live database but does not guarantee erasure from historical backups or freed SQLite pages.
- **Dependencies/conflicts:** W3 ownership helpers are reused; F6 PR #66 is merged.
- **PR/effort:** `feature/project-settings`; merged as PR #69.

### Phase 5 - W5 Dataset management (merged, PR #70)

- **Status:** Implemented on `feature/dataset-management`; manual acceptance was reported as successful overall, with individual checks not recorded here; merged as PR #70.
- **API:** owner-scoped `POST /projects/{id}/datasets` reuses project-creation CSV/JSON parsing and metadata validation. Batches validate fully before transactional insertion. `DELETE /projects/{id}/datasets/{datasetId}` uses `BEGIN IMMEDIATE`, returns 404 for inaccessible resources, and returns 409 whenever any run references the dataset.
- **UI:** Add Dataset uses the existing dialog, selection hook and validation worker. The project workspace shows dataset previews and deletion actions, refreshes after changes, explains reference restrictions, and presents an empty state with run creation disabled when no datasets remain. Demo projects remain read-only.
- **Concurrency and rollback:** Upload rechecks project ownership under the write lock after parsing. Dataset deletion serializes against project deletion and run association writes. Batch insert and delete failures roll back transactionally. No schema migration was needed.
- **Verification:** 419 backend/LLooM tests and 77 focused backend tests passed on the F6-integrated baseline; 49 frontend tests plus lint, typecheck and formatting checks passed. Production frontend build passed. Isolated Docker smoke exercised development login, project creation, multipart CSV+JSON upload through the Next.js BFF, project/run-page refresh, dataset deletion, and persistence of a project and dataset across container removal/recreation. Browser-level manual acceptance details were not independently recorded.
- **Deletion limitation:** Deletion removes the dataset from the live database but does not guarantee erasure from historical backups or freed SQLite pages. Upload/resource limits remain deferred to W9.
- **Dependencies/conflicts:** W3 ownership helpers and W4 transaction patterns are reused. F6 PR #66 is merged into `develop`; W5 does not edit `runs.py`.
- **PR/effort:** `feature/dataset-management`; merged as PR #70.

### Phase 6 - W6 Run Settings and management (merged, PR #71)

- **Status:** Implemented on `feature/run-settings`; manual acceptance was reported as satisfactory and merged as PR #71.
- **API:** `PATCH /runs/{id}/metadata` trims and validates names, rejects extra fields, and changes only the name and existing `updated_at` timestamp. Existing `PATCH /runs/{id}` draft configuration behavior remains; saving a stale editor preserves the persisted run name. `DELETE /runs/{id}` returns 404 for inaccessible runs and 409 when the run or any associated job is Pending or Running.
- **Deletion and concurrency:** Deletion takes `BEGIN IMMEDIATE`, removes jobs and the run row transactionally, and preserves projects, datasets, unrelated runs, accounts, and settings. Run start/retry, cancellation, draft updates, and project/dataset deletion serialize through SQLite write transactions. Workers do not write after committing terminal state; queued cancelled jobs exit without resurrecting deleted runs. No migration was needed.
- **Duplicate as Draft:** Reuses the existing draft creation endpoint, creates a new run/session, and recalculates estimates using current model settings. It copies only the dataset and supported analysis configuration; it does not copy jobs, execution history, costs, concepts, scores, or results, and it never starts automatically.
- **UI:** Adds `/projects/{projectId}/runs/{runId}/settings`, settings navigation in project run rows and results, configuration and execution metadata, rename, Duplicate as Draft, and persisted-name deletion confirmation. Draft configuration links to the existing editor; non-Draft configuration is read-only. Fixture projects remain outside authenticated mutations.
- **Verification:** 259 backend tests, 188 LLooM library tests, and 54 frontend tests passed. Frontend typecheck, lint, formatting, and production build passed. Isolated Docker smoke verified development authentication, project creation, dataset upload, run rename, session/data persistence across container removal and recreation, BFF run deletion, and preservation of the project/dataset. The smoke used a synthetic Draft run inserted into the isolated test database for settings/deletion checks; it did not execute generation or scoring through Docker. Manual acceptance was reported satisfactory; individual checks are not enumerated here.
- **Deletion limitation:** Removing a run deletes it from the live SQLite database but does not guarantee forensic erasure from freed SQLite pages, WAL files, filesystem snapshots, or historical backups.
- **PR/effort:** `feature/run-settings`; merged as PR #71.

### Phase 7 — W7 Account Settings (merged, PR #72)

- **Status:** implemented and manually accepted; merged as PR #72. The follow-up CI correction scopes the stale session cookie to the test host.
- **UI:** authenticated account information, logout, user-specific model/provider state, explicit credential removal, and account deletion with clear consequences and typed confirmation.
- **Backend:** owner-scoped credential removal; transactional deletion of owned resources; active-work protection; session revocation and cookie clearing. No key or encryption secret is returned.
- **Verification:** focused and full test results are recorded in the implementation report; isolated Docker smoke and manual acceptance passed.
- **PR/effort:** `feature/account-settings`; M.

### Phase 8 — W8 UI Completion (merged at `e30e8cc`; partial manual acceptance)

- **Audit/action:** centre API & Model Settings to match Account Settings. Standardize settings-page layout, maximum content width, header alignment, and spacing. Remove the redundant Open Project button and Import Project (project import/export is out of scope). Implement dashboard search by project name and description using existing project summaries. Remove the Advanced Model Settings placeholder. Complete Help/About navigation. Audit remaining non-functional controls and placeholders. Preserve automatic pipeline review/selection and result CSV/JSON.
- **Dashboard:** remove Open Project and Import Project, retain New Project, rename Recents to Projects, and filter existing summaries client-side by case-insensitive name/description without changing last-opened order. Desktop/mobile controls share one dashboard query; whitespace is empty; empty-project and no-match states differ. Fixture data stays on its existing explicit route and is never merged with authenticated project summaries.
- **Settings:** use a shared centered max-width layout across Account, API & Model, Project and Run Settings. Remove the unsupported Advanced tab while retaining functional model controls.
- **Results/navigation:** implement derived Outlier Details using existing results/selectors, excluding incomplete scores and preserving grouping/document URL state. Complete Help/About with task guidance and verified project/research links. Preserve backend-provided groupings, concept/document details and result CSV/JSON exports.
- **Verification:** 63 frontend regression tests pass, including 6 W8 focused cases; lint, typecheck and format checks pass; production build passes. One isolated Compose smoke used a fresh named volume, local development auth, no provider calls, dashboard project creation/search/clear, responsive mobile search, Help Escape/focus restoration, fixture Outlier Details/grouping/document navigation. Manual acceptance passed for dashboard, project search and settings layouts. Results were not manually verified because no completed analysis was available; defer this check to W10 end-to-end acceptance. `git diff --check` passed. The existing development DB is untouched.
- **Dependencies/PR:** auth routing settled; implementation merged at `e30e8cc`. W10A owns manual results verification. S–M.

### Phase 9 — W9 Production Hardening (complete; merged in PR #74 at `8c9fcd1`)

- **Controls:** configurable upload/request/shape/text/name/run-configuration limits; per-user and global job admission; bounded per-user/global rate limits for upload, draft, start/retry and model test; existing safe error handling, production auth checks, dependency audit, and container optimization. Existing authentication, provider restrictions, execution lifecycle, CSRF, and SQLite architecture are retained.
- **Restart behavior:** verify interrupted jobs fail safely, retry is explicit, and no automatic paid rerun occurs. Preserve safe persisted errors.
- **Tests:** boundary, rate, concurrency, secret redaction, restart/retry, production config rejection of dev bypass.
- **Deferred from W3 image review:** multi-stage API image reduced displayed size from 1.92 GB to 1.48 GB while retaining notebook/library dependencies. Import profiling attributes most cumulative import time to `umap`/`pynndescent`; broad lazy loading is deferred. See the W9 report for measurement limitations and results-size risk.
- **Dependencies:** remain single-process/single-worker with SQLite. No provider requests or hosting provisioning are part of W9.
- **Retained W9 verification:** 472 backend/LLooM tests and 63 frontend tests passed; lint, typecheck, formatting, production build, production-container builds and isolated smoke checks passed; Compose and Caddy validation passed; audited locked dependencies reported no known vulnerabilities; offline resource benchmarks and concurrent admission checks completed. These are retained W9 results, not rerun in W10A. W9's manual acceptance was waived and not performed. W9 configuration, measurements, and limitations are in `w9-production-hardening.md`.

### Phase 10 — W10A finalization and W10B deployment

- **W10A — finalization and handoff: complete and accepted.** Documentation audit, public Web README, roadmap, deployment guide, automated verification, isolated mocked browser acceptance, and owner-confirmed manual UI inspection are recorded. Unperformed manual checks were waived; see [the acceptance record](testing.md#w10a-acceptance-record). Three supplied screenshots are integrated into the Web README.
- **Deferred to W10B:** production Google OAuth and HTTPS, deployed account-isolation acceptance, persistent-storage and backup/restore verification, and live production acceptance. No paid provider requests were made in W10A.
- **Provider calls:** one bounded real-provider smoke test only after explicit spending approval and budget; no paid CI calls.
- **W10B — actual deployment/live acceptance:** another developer primarily owns infrastructure provisioning, selected-host deployment, public OAuth/TLS verification, persistence/backup checks, and live acceptance. No provider or infrastructure has been selected or provisioned. W10A completes documentation and acceptance; W10B performs deployment.
- **Acceptance:** HTTPS, private FastAPI, persistent/restore-tested data, no cross-account access, no operator-key use, completed workflow, exports, restart safety and VPS capacity demonstrated.
- **PR/effort:** `acceptance-vps-launch`; M.

## 4. Priorities, risks and unresolved decisions

1. W1–W9 are complete and merged into `develop` at W9 merge commit `8c9fcd1`.
2. W10A documentation, acceptance, and deployment handoff are complete and accepted. Unperformed manual checks were waived and are accurately identified in the acceptance record.
3. W10B owns actual public deployment and live acceptance, primarily by the other developer. It remains pending and is not complete.
4. No hosting provider or infrastructure has been selected or provisioned; Render remains a possible option, not a requirement.

W7 implementation decisions: use the existing session/CSRF boundary and SQLite schema; do not restore deleted resources on Google re-registration; retain the existing backup and forensic-erasure limitations.

Major risks are SQLite write contention under concurrent jobs, in-process work lost on restart, unbounded LLM spend, accidental use of operator credentials, session-cookie/CSRF mistakes, and unsafe handling of pickle data. Keep initial deployment single-node/single-process with strict limits; add infrastructure only when measured need warrants it.

## 5. W7 baseline and completion

W7 started from the verified W6 merge at `3e9ba64`; implementation and manual acceptance completed on `feature/account-settings` and merged as PR #72 (`82b0c69`). The follow-up test correction scopes a stale session cookie to its test host. Tests used isolated temporary databases and mocked providers. The existing development database was not modified.

## 6. W8 baseline and implementation

W8 started from `82b0c69`, which includes W7 PR #72 and its CI correction. It is merged at `e30e8cc` after its CI corrections. Dashboard, project search and settings layout manual acceptance passed. Results were not manually verified because no completed analysis was available; W10A acceptance covers results and exports. The implementation removes Open Project, Import Project and the Advanced Model Settings tab; centers the four settings pages; adds shared, ordered, client-side dashboard search; completes Help/About and derived Outlier Details; and updates frontend/roadmap documentation. Analysis CSV/JSON exports, automatic concept review, backend grouping data and existing project/dataset/run/account operations remain available. Fixture and authenticated project data remain separate.

Validation: `npm test` (63 passing), `npm run check` (lint, typecheck, Prettier check), `npm run build`, and `git diff --check` passed. One isolated `lloom-w8-smoke` Compose stack used a temporary named volume and was browser-checked without provider calls; the existing development database was untouched. W9 implementation and findings are recorded in `internal_docs/w9-production-hardening.md`; deployment remains W10B work.
