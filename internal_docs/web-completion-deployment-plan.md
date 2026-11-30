# LLooM Web: Application Completion and Deployment Plan

Revised after approval of the W1–W10 scope and baseline inspection on the local branch `docs/consolidate-developer-guides` at `56e35d755c0796013877174ded5ffc768a9c4c2d` (Nov 29, 2026). The local tree was clean. The branch tracks `origin/docs/consolidate-developer-guides`; `develop` is `2c7a4b4`. Inspection used a command-scoped Git safe-directory setting; global Git ownership protections were not changed.

This document records the approved plan and implementation status. W1 and W2 are merged. W3 implementation has passed manual acceptance testing and is awaiting merge. Public deployment remains prohibited until essential W9 safeguards are complete.

## 1. Verified baseline

### 1.1 Application architecture

- Next.js routes cover project creation/workspaces, run draft/review/edit/progress/results, and model settings (`lloom_web/src/app`). Server-side API handlers and clients live under `src/app/api` and `src/lib/api`.
- FastAPI assembles project, settings, run, result, job, and health endpoints in `lloom_api/app/main.py`. Next currently proxies selected operations; production should retain that public boundary.
- SQLite schema is created with `CREATE TABLE IF NOT EXISTS` in `lloom_api/app/db.py`; it has projects, datasets, runs, jobs, and a single global model-settings row. There is no versioned migration framework in the inspected code.
- Dataset bytes are stored in SQLite `datasets.file_blob` (CSV/JSON source bytes). Run sessions are serialized into `runs.session_pickle` using Python pickle (`db.py`, `jobs.py`, `runs.py`). Therefore the initial persistent application data is principally the SQLite database file; do not introduce an upload volume without a specific storage change. Backups must include the DB and must be protected as sensitive data. Pickle must only be loaded from a trusted, access-controlled DB.
- Jobs run in-process via `JobManager`; startup fails jobs interrupted by server shutdown. Compose should start one API process initially and bound concurrency. Do not add a broker until measurements require it.
- Model settings currently support OpenAI through the UI/backend; local Ollama/developer provider support exists and is documented in `lloom_api/LOCAL_MODELS.md`. Hosted user runs must never fall back to operator credentials or local developer configuration.
- `internal_docs/web-architecture.md` documents existing API shapes, fixture resolution, results and exports. `internal_docs/testing.md` documents offline testing.
- Fixture examples are explicit: project IDs `1`, `2`, `3`, `fixture-project`, fixture project workspace and simulated runs/results. The architecture document says backend failures do not fall back to fixtures. Preserve that boundary; production must disable fixture routes or restrict them to non-sensitive read-only demo behavior behind explicit configuration.
- Visible incomplete or cut-scope areas include inert Help/profile links, `Advanced settings are not implemented yet` in model settings, Outlier Details and Run Settings placeholder actions in results, Project Settings/Add Dataset entry points, and project import UI in `ProjectActions`. Inspect each before removing or wiring it. Do not remove analysis CSV/JSON exports or automatic concept review/selection.

### 1.2 F1–F6 integration status

The branch contains no proposed F1–F6 fixes from the supplied D1 plan. Inspected evidence includes: `review_merge` still appears at the existing implementation; `workbench.py` still calculates `floor(target_n_concepts / est_n_clusters)` and shrinks later rounds with `floor(... * 0.75)`; `runs.py` still calls `score(score_all=True)`; `runs.py` has `validate_configuration` but no `validate_rows`; F6 constants/messages are absent. The F3 results serialization path and F2 unique-name helper also have no corresponding additions. This verifies absence in this checkout, not PR status elsewhere. Check `develop`/open PRs before touching overlapping files.

Relevant conflict hotspots: `lloom_api/app/runs.py` for F4–F6 and run management; `lloom_api/app/db.py` for ownership, migrations, account deletion and settings; `text_lloom/src/text_lloom/workbench.py` for F5; `concept_induction.py` for F1/F2. Coordinate with defect owners and land F1–F6 before final acceptance.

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

- **Objective:** verify active `develop`, pending F1–F6 PRs, worktree and API contracts immediately before coding.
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

### Phase 3 — W3 ownership and credential isolation (implementation complete; merge pending)

- **Database:** migration 3 adds nullable project ownership; dataset, run, job, result, and export access inherits ownership through project relationships. It adds same-project run/dataset integrity triggers, encrypted per-user model settings, a credential key-check sentinel, and encrypted quarantine for legacy global credentials. Legacy projects remain unowned until explicit local CLI adoption. Migration stops on inconsistent legacy relationships without rewriting them.
- **Authorization:** project creation derives the owner only from the authenticated session. All project/run/job/results/export queries and mutations are owner-scoped and return consistent 404s for inaccessible records. Checks precede serialized-session loading, provider construction, and background execution. Next forwards session cookies; FastAPI remains the authorization authority.
- **Credential security:** AES-256-GCM credentials use user/context-bound associated data and a persistent 32-byte base64url key supplied by `MODEL_CREDENTIAL_ENCRYPTION_KEY`. Missing, malformed, or incorrect keys fail closed. Hosted Google users cannot fall back to operator or developer credentials. Environment/Ollama fallback remains restricted to explicitly enabled local development auth.
- **Background execution:** owner identity comes from persisted run/project relationships, not the initiating session. Each job retains an in-memory model configuration snapshot; retries resolve the owner's current settings.
- **Legacy operations:** the local-only adoption CLI requires explicit IDs and verified-backup confirmation; project and quarantined credential adoption are separate operations. Historical backups, WAL files, and freed SQLite pages may still retain pre-migration plaintext credentials.
- **Tests/acceptance:** 373 backend/LLooM tests passed in Docker; 40 frontend tests passed; frontend lint/typecheck/format/build passed. Manual two-account ownership and settings acceptance passed. Docker persistence, backup/restore, wrong-key rejection, and logout checks passed. No live Google calls or paid provider requests were used for automated tests.
- **Scope boundary:** account deletion and credential clearing remain W7 work. W3 does not add user-facing management pages.
- **Files:** migration/database helpers, credentials module, local adoption CLI, resource routers/job manager/settings, tests, environment templates, and deployment/API documentation.
- **Dependencies/conflicts:** F4 PR #67 was merged into `develop` before W3 integration. F6 PR #66 remains open and non-mergeable; coordinate overlap in `runs.py`, `jobs.py`, and `lloom_api/README.md` before resolving it. W3 contains no F6 implementation.
- **Acceptance/PR:** no cross-account access or credential fallback/leak; legacy resources remain inaccessible until adopted; manual acceptance passed. Branch `feature/user-resource-isolation`; merge is pending.

### Phase 4 — W4 Project Settings (separate PR)

- **Status:** Implemented on `feature/project-settings`; all 11 manual acceptance checks passed; merge is pending.
- **API:** Authenticated, CSRF-protected `PATCH /projects/{id}` validates and normalizes name/description, and `DELETE /projects/{id}` removes jobs, runs, datasets, and project rows transactionally. Missing or foreign projects return 404; Pending/Running work returns 409.
- **Concurrency and ownership:** Project ownership is checked under `BEGIN IMMEDIATE`. Deletion serializes with run start; deletion-first prevents work submission, while start-first leaves active work protected. Draft creation/update revalidate ownership and dataset associations after estimation and before writing.
- **UI:** Dedicated settings page edits name/description, shows creation/last-opened dates and dataset/run counts, preserves unsaved edits after failed saves, requires the persisted project name for deletion, and returns to the dashboard after deletion. Fixture projects remain read-only.
- **Verification:** 387 backend/LLooM regression tests passed; final focused project-settings/authentication tests passed (34); 44 frontend tests and frontend lint/typecheck/format checks passed; production frontend and Docker images built. Docker smoke verified authenticated BFF update/delete and persistence across API container recreation. Its multipart upload harness was incomplete; project creation through upload was verified in all 11 manual acceptance checks.
- **Deletion limitation:** Deletion removes records from the live database but does not guarantee erasure from historical backups or freed SQLite pages.
- **Dependencies/conflicts:** W3 ownership helpers are reused. F6 PR #66 remains open; W4's `runs.py` changes are limited to draft persistence checks after estimation, separate from F6's `work()` changes. Recheck and resolve any textual overlap during integration.
- **PR/effort:** `feature/project-settings`; merge pending.

### Phase 5 — W5 Dataset management (separate PR)

- **Status:** Implemented on `feature/dataset-management`; manual acceptance was reported as successful overall, with individual checks not recorded here; merge is pending.
- **API:** owner-scoped `POST /projects/{id}/datasets` reuses project-creation CSV/JSON parsing and metadata validation. Batches validate fully before transactional insertion. `DELETE /projects/{id}/datasets/{datasetId}` uses `BEGIN IMMEDIATE`, returns 404 for inaccessible resources, and returns 409 whenever any run references the dataset.
- **UI:** Add Dataset uses the existing dialog, selection hook and validation worker. The project workspace shows dataset previews and deletion actions, refreshes after changes, explains reference restrictions, and presents an empty state with run creation disabled when no datasets remain. Demo projects remain read-only.
- **Concurrency and rollback:** Upload rechecks project ownership under the write lock after parsing. Dataset deletion serializes against project deletion and run association writes. Batch insert and delete failures roll back transactionally. No schema migration was needed.
- **Verification:** 419 backend/LLooM tests and 77 focused backend tests passed on the F6-integrated baseline; 49 frontend tests plus lint, typecheck and formatting checks passed. Production frontend build passed. Isolated Docker smoke exercised development login, project creation, multipart CSV+JSON upload through the Next.js BFF, project/run-page refresh, dataset deletion, and persistence of a project and dataset across container removal/recreation. Browser-level manual acceptance details were not independently recorded.
- **Deletion limitation:** Deletion removes the dataset from the live database but does not guarantee erasure from historical backups or freed SQLite pages. Upload/resource limits remain deferred to W9.
- **Dependencies/conflicts:** W3 ownership helpers and W4 transaction patterns are reused. F6 PR #66 is merged into `develop`; W5 does not edit `runs.py`.
- **PR/effort:** `feature/dataset-management`; merge pending.

### Phase 6 - W6 Run Settings and management (implementation complete; merge pending)

- **Status:** Implemented on `feature/run-settings`; manual acceptance was reported as satisfactory; merge is pending. This records the overall acceptance report and does not claim that every individual check was separately reported.
- **API:** `PATCH /runs/{id}/metadata` trims and validates names, rejects extra fields, and changes only the name and existing `updated_at` timestamp. Existing `PATCH /runs/{id}` draft configuration behavior remains; saving a stale editor preserves the persisted run name. `DELETE /runs/{id}` returns 404 for inaccessible runs and 409 when the run or any associated job is Pending or Running.
- **Deletion and concurrency:** Deletion takes `BEGIN IMMEDIATE`, removes jobs and the run row transactionally, and preserves projects, datasets, unrelated runs, accounts, and settings. Run start/retry, cancellation, draft updates, and project/dataset deletion serialize through SQLite write transactions. Workers do not write after committing terminal state; queued cancelled jobs exit without resurrecting deleted runs. No migration was needed.
- **Duplicate as Draft:** Reuses the existing draft creation endpoint, creates a new run/session, and recalculates estimates using current model settings. It copies only the dataset and supported analysis configuration; it does not copy jobs, execution history, costs, concepts, scores, or results, and it never starts automatically.
- **UI:** Adds `/projects/{projectId}/runs/{runId}/settings`, settings navigation in project run rows and results, configuration and execution metadata, rename, Duplicate as Draft, and persisted-name deletion confirmation. Draft configuration links to the existing editor; non-Draft configuration is read-only. Fixture projects remain outside authenticated mutations.
- **Verification:** 259 backend tests, 188 LLooM library tests, and 54 frontend tests passed. Frontend typecheck, lint, formatting, and production build passed. Isolated Docker smoke verified development authentication, project creation, dataset upload, run rename, session/data persistence across container removal and recreation, BFF run deletion, and preservation of the project/dataset. The smoke used a synthetic Draft run inserted into the isolated test database for settings/deletion checks; it did not execute generation or scoring through Docker. Manual acceptance was reported satisfactory; individual checks are not enumerated here.
- **Deletion limitation:** Removing a run deletes it from the live SQLite database but does not guarantee forensic erasure from freed SQLite pages, WAL files, filesystem snapshots, or historical backups.
- **PR/effort:** `feature/run-settings`; merge pending.

### Phase 7 — W7 Account Settings (separate PR)

- **UI:** real authenticated Google profile, logout, user-specific model/provider state, explicit key removal, account deletion with clear consequences and confirmation.
- **Backend:** account/session endpoints from Phase 3 surfaced through UI; model settings already owner-scoped. Never return the key. Account deletion revokes sessions and safely cleans owned data.
- **Tests:** fake account profile, logout, key set/clear/status, deletion and session invalidation without Google network.
- **Dependencies/acceptance:** Phases 2–3; account removal is functional and cannot strand active jobs.
- **PR/effort:** `account-settings`; M.

### Phase 8 — W8 Navigation and scope cleanup

- **Audit/action:** implement project search over owned projects and Open Project navigation; wire Help/Documentation/About to real content or remove links; implement Outlier Details if available result payload suffices, otherwise remove misleading control. Remove manual concept create/edit/select/rescore UI, Advanced Model Settings placeholder, archive import/export and unsupported custom grouping/bin controls. Preserve automatic pipeline review/selection and result CSV/JSON.
- **Fixtures:** retain explicit fixture demos for development/testing; production must not authenticate through fixture identities or expose fabricated content as real user data. Prefer build/runtime gate plus backend auth on all real data routes.
- **Tests/acceptance:** every control navigates or operates truthfully; fixture routes unavailable or clearly segregated in production; auth applies on direct URLs.
- **Dependencies/PR:** auth routing settled; `ui-navigation-scope-cleanup`; S–M.

### Phase 9 — W9 safeguards and hardening

- **Controls:** upload byte/row/text caps; run parameter and document limits; per-user active-run and global concurrency caps; rate limits for auth, upload, draft, start and model test; provider allowlist; execution timeouts; safe logging/errors using existing sanitization; secure cookies and CSRF; spend estimates and explicit run confirmation; dependency/image checks; host firewall, updates and key rotation.
- **Restart behavior:** verify interrupted jobs fail safely, retry is explicit, and no automatic paid rerun occurs. Preserve safe persisted errors.
- **Tests:** boundary, rate, concurrency, secret redaction, restart/retry, production config rejection of dev bypass.
- **Deferred from W3 image review:** measure and optimize the approximately 1.92 GB expanded API image (not a W3 regression; W2 and W3 are equivalent at that metric). Consider removing build toolchains from the runtime image and separating notebook/Jupyter dependencies from the API install while preserving notebook compatibility. Profile the observed 70–84 second cold API startup; existing evidence points to CPU-heavy scientific imports, but the startup path has not been profiled. These are W9 tasks, not W3 blockers.
- **Dependencies:** implement critical limits with relevant endpoint PRs; final audit before launch.
- **Acceptance/PR:** documented limits are enforced server-side; `production-safeguards`; M.

### Phase 10 — W10 acceptance and deployment

- **Steps:** production clean DB initialization/migrations; DNS, Caddy HTTPS, Google production OAuth callback; persistence and backup restore; restart/recovery; two-account isolation; project/dataset/run lifecycle; complete authenticated analysis; CSV/JSON exports; resource/performance measurements; final docs and reproducible demonstration.
- **Provider calls:** one bounded real-provider smoke test only after explicit spending approval and budget; no paid CI calls.
- **Coordination:** run F1–F6 regression suite after fixes merge; verify notebook compatibility and research deliverables.
- **Acceptance:** HTTPS, private FastAPI, persistent/restore-tested data, no cross-account access, no operator-key use, completed workflow, exports, restart safety and VPS capacity demonstrated.
- **PR/effort:** `acceptance-vps-launch`; M.

## 4. Priorities, risks and unresolved decisions

1. Confirm `develop` and F1–F6 PR status; this inspected branch is documentation-only relative to `develop` and lacks those fixes.
2. Implement W1 migration foundation and deployment boundary, then W2 auth, then W3 ownership before management APIs.
3. Land W4/W5 and W6/W7 as separate PRs as requested; W8 can run in parallel after route/auth conventions stabilize.
4. Enforce W9 essential limits throughout; complete W10 only after F1–F6 and research deliverables are ready.

Resolve before implementation: cookie forwarding behavior and CSRF token propagation across Next handlers; local database treatment for pre-auth projects (preserve without assigning ownership); selected migration library/rollback policy; credential encryption/key rotation and recovery; exact data deletion and backup retention policy; measured VPS sizing and upload/run limits; whether Outlier Details is worth implementing.

Major risks are SQLite write contention under concurrent jobs, in-process work lost on restart, unbounded LLM spend, accidental use of operator credentials, session-cookie/CSRF mistakes, and unsafe handling of pickle data. Keep initial deployment single-node/single-process with strict limits; add infrastructure only when measured need warrants it.

## 5. Readiness to begin W1

The repository baseline is sufficiently understood to start W1 planning/implementation after the plan is approved. The Git blocker is resolved without global configuration changes. Before coding, recheck the actual `develop` checkout and F1–F6 integration state, since this verified branch is `docs/consolidate-developer-guides`, not `develop`. W1 should first verify DB path, temporary upload handling, migration behavior on a copied local DB, and SQLite backup consistency; it must not mutate or reset existing development data.
