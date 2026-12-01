# W9 Production Hardening

W9 is implemented on `feature/production-hardening`, based on W8 merge `e30e8cc`. This document records W9-specific controls and operating requirements; the consolidated web documentation remains W10A work.

## Runtime limits

The backend validates all resource and rate configuration when the application is constructed. Invalid integers, values below the minimum, an upload file limit larger than the request limit, or a minimum concept count above the maximum fail closed. The values are passed through Compose and listed in `.env.production.example`.

| Control | Default | Rejection behavior |
| --- | ---: | --- |
| Individual upload | 8 MiB | 413 with a per-file size explanation |
| Full HTTP request body | 20 MiB | 413; measured from streamed chunks even without reliable `Content-Length` |
| Files per multipart request | 5 | 422 before file parsing |
| Dataset rows | 10,000 | CSV shape is preflighted before pandas allocation; JSON is rejected after bounded decode |
| Dataset columns | 50 | CSV header is preflighted; JSON shape checked after bounded decode |
| One document's selected analysis text | 8,000 characters | 422 with row and source-edit guidance; no truncation |
| Aggregate selected analysis text | 32 MiB UTF-8 | 422 with configured limit; no truncation |
| Target concepts | 1–20 | 422 field error before estimation or execution |
| Seed phrase | 500 characters | 422 field error |
| Project/run names | 120 characters | 422 field error |

The file and body limits account for multipart overhead: the body cap applies to all bytes including form fields and boundaries. The Next.js BFF forwards multipart streams without parsing and rebuilding them. Caddy applies the same configured cap at the public edge, and the ASGI middleware independently checks advertised length and counts actual body chunks. Direct public API exposure remains unsupported; Compose exposes the API only on private networks.

Datasets already in SQLite remain viewable and deletable. New analysis requests re-check the selected text column and dataset shape at draft creation, edit, and execution start, so an old oversized dataset is not silently changed or automatically deleted. Completed results and CSV/JSON exports are not subject to a new response-size rejection.

## Admission and rate controls

The deployment remains one API process with one analysis worker. Under a SQLite `BEGIN IMMEDIATE` admission transaction, the service permits at most one globally Running job plus one globally Pending job and at most one Pending/Running job per owner. Admission rejection creates no job and does not claim/change the run. Pending work is therefore bounded with the executor's existing single worker.

Draft estimation and upload parsing each have a global process-local semaphore, defaulting to one. Sliding-window rate state is process-local, thread-safe, and bounded at 10,000 identity/action keys. At capacity it expires stale entries and rejects new identities briefly rather than evicting active counters. Responses use HTTP 429 and `Retry-After`.

| Endpoint group | Per user | Global process ceiling |
| --- | ---: | ---: |
| Draft create/update | 5/min | 30/min |
| Start/retry | 3/10 min | 12/10 min |
| Model connection test | 3/10 min | 30/10 min |
| Project/dataset uploads | 5/min | 30/min |

Ordinary job polling is not rate-limited. These in-process counters require one API process; a future multi-process deployment would need a shared limiter or enforced single-process topology.

## Security and dependency review

The existing Google OAuth, opaque server-side session, secure production cookie, CSRF token/Origin checks, per-resource ownership, per-user AES-GCM model credential storage, safe provider diagnostics, and exception sanitization remain the authority. Production startup rejects incomplete OAuth, non-HTTPS origin/redirect configuration, insecure session cookies, developer auth bypass, and missing/invalid credential encryption configuration. Provider selection in the hosted UI remains OpenAI-only; arbitrary development endpoint configuration remains restricted to local development.

Compose keeps FastAPI off the public edge and Caddy terminates TLS and enforces the public body limit. Dataset/results render through React text values and exports are attachment responses. The only `dangerouslySetInnerHTML` use is the static theme bootstrap in the layout, not user content. Pickled analysis sessions remain sensitive trusted-database content and must not be restored from untrusted sources.

The locked Authlib version was raised from 1.7.1 to 1.9.1 after the isolated Python audit reported OAuth/JWT/OIDC validation advisories. A final `pip-audit -r requirements-container.lock` in a disposable environment reported no known vulnerabilities. The seven moderate npm findings were limited to development-tooling transitive dependencies (`typescript-eslint`/`minimatch`); compatible lockfile updates were applied using `npm audit fix`, without force. A clean `npm ci` completed and `npm audit` reported zero findings, including `npm audit --omit=dev` (zero production findings). The Docker runtime venv removes pip and setuptools after installation; the final image smoke confirmed neither is importable. GitHub Actions uses lockfile-based dependency installation and frontend checks passed after the lock update.

The Caddy image was advanced to 2.11.8 after advisory review. The reported upstream issues affect older releases; the high-severity host-derived file-server root issue does not match LLooM's Caddyfile routes, which do not configure `root`, `file_server`, or PHP. No unresolved known application dependency advisory was found in the audited locked sets. This does not replace regular future scans.

No critical or high application security finding was identified in the focused review. Existing OAuth state/nonce and production callback validation, secure cookie defaults, CSRF token plus Origin checks, ownership checks, development-auth restrictions, per-user AES-GCM credential encryption, outbound provider restrictions, error sanitization, and React text rendering were confirmed in code and regression coverage. The API remains private behind Caddy. Backups are sensitive and must be access-restricted and encrypted separately from the credential key. The residual risks are operational backup exposure, trusted-database pickle loading, and the result materialization/size concern described below; there was no independent penetration test.

Severity summary: **Critical/High:** none found in the reviewed application configuration and code. **Moderate:** the pre-update Authlib advisories were remediated by the compatible Authlib update; the seven npm moderate development-tooling advisories were remediated through non-forced lockfile updates. **Low/operational:** keep backups protected with the separate credential key, restrict trusted SQLite/pickle inputs, and continue scheduled dependency scanning. **Unresolved availability risk:** result growth can still consume memory; this is documented below and the 32 MiB response cap remains deferred to avoid making valid completed results inaccessible.

SQLite backups use the online backup API. Treat exported backups as sensitive because they include user data and encrypted provider credentials; store them with restrictive access and encryption, and preserve the separately managed credential-encryption key. Existing backup/restore support and persistent `/data` volume are retained. Account/project deletion does not erase historic backups, WAL copies, filesystem snapshots, or freed database pages.

## Docker and benchmark findings

The API production target now installs dependencies and builds the local wheels in a compiler-enabled builder, then copies the venv and tokenizer resources into the same pinned slim Python base without compiler packages. It retains the existing pinned runtime dependency set (including notebook/library dependencies) to avoid breaking the original LLooM package. Notebook dependencies are present in the shared lock and `text_lloom` declares Jupyter/ipywidgets dependencies; removing or splitting them is deferred until a compatibility-safe dependency model is demonstrated.

Measurements are host/container-specific, not a provider guarantee:

| Measurement | Before | After/current |
| --- | ---: | ---: |
| API production image (`docker image ls` cumulative virtual size) | 1.92 GB | 1.48 GB |
| API unique image layers (`docker system df -v`) | 438.9 MB | 330.8 MB |
| Web production image (`docker image ls` cumulative virtual size) | 421 MB | 421 MB |
| Web unique image layers (`docker system df -v`) | 177.6 MB | 103.1 MB |
| API cold container to startup log | 41.6 s | 45.0 s |
| API idle RSS sample after readiness | 502.9 MiB | 504.6 MiB |
| API startup complete to Uvicorn ready log | included in 41.6 s total | <0.01 s |

The roughly 23% API reduction is from Docker CLI cumulative virtual size; `docker system df -v` showed API shared layers of 1.482 GB before and 1.145 GB after, with unique layers falling from 438.9 MB to 330.8 MB. The displayed/cumulative size sums image layers and is not unique disk use when layers are shared. The web image's unique layers were 103.1 MB (318.2 MB shared). Registry-compressed transfer size was not measured; it cannot be inferred from either `docker image ls` or `docker system df` output. The API image optimization removes build tools and pip/setuptools from the final runtime environment but does not reduce the shared Python dependency set. Import-time profiling shows approximately 44.8 seconds of cumulative imports in this machine/container environment; the largest visible tree is `umap`/`pynndescent` (about 41 seconds cumulative), including `pynndescent.rp_trees` (about 15 seconds). Startup optimization was not attempted because it would require broader import/loading changes and historical 70 to 84 second observations were not reproduced on this host. Container startup samples were collected under Docker Desktop and concurrent build/test activity, so repeat on the intended host. The measured Docker timestamp-to-Uvicorn-ready sample was about 45 seconds.

The image reduction is calculated from Docker's displayed rounded image sizes (1.92 GB to 1.48 GB); it is approximate. Final optimized API image build and production startup/readiness smoke passed. Web image remains 421 MB; the frontend production build and tests pass.

The 32 MiB serialized-result proposal is deferred. A result can contain up to 10,000 documents times 20 concepts of score records, plus rationale/evidence, documents and metadata. The provider response text is not currently size-bounded, and the result API materializes all records for its existing UI and exports. Rejecting serialization after a successful analysis could permanently strand completed results; adding safe pre-admission bounds/pagination would be a larger result-architecture change. Existing results and exports are preserved. Measure representative result load/export cost before considering pagination or an enforceable output bound.

## Reproducible benchmark procedure

Use production images, a fresh temporary SQLite database (or tmpfs in a disposable container), the locked dependencies, and no credentials capable of paid provider calls. Record CPU/memory limits, host OS/CPU, Docker version, image IDs, workload fixture hash, and at least three cold starts. Probe `/ready` every 250 ms from container start. Sample RSS/CPU every second with `docker stats --no-stream`.

Use deterministic CSV/JSON fixtures of 100 rows × 5 columns and 5,000 rows × 10 columns with realistic UTF-8 text; include boundary fixtures at 10,000 rows, 50 columns, 8,000 text characters, 32 MiB aggregate selected text, 8 MiB file, 20 MiB multipart body, and 5 files. Record parse/upload wall time, peak API RSS, temporary/database size, and 413/422 behavior. Use a mocked provider fixture for one small (100 rows, 5 target concepts) and one medium (1,000 rows, 10 target concepts) full gen/score cycle; label its CPU/memory as simulated and exclude its latency from real provider expectations. Benchmark completed-result JSON loading and CSV/JSON export on the same fixtures. Run independent concurrent users to verify one active + one pending admission and a 429 for further work. Repeat a provider-backed timing only if separately approved; W9 makes no paid calls.

### Captured production-image HTTP workload

An additional isolated run used `lloom-w9-final-api` under a 2 GiB memory and 2 CPU cgroup cap, a fresh `/tmp/w9-bench.sqlite` database, FastAPI `TestClient` requests (real ASGI HTTP request parsing inside the image), deterministic fixtures, and a process RSS sampler at 5 ms intervals. All counters below are process RSS, including the imported API and the in-process TestClient; values are sampled peaks, not kernel-enforced maximums. No application source or production image was changed for this benchmark.

| Operation | Fixture / output | Wall time | Process CPU | Peak RSS (sampled) |
| --- | --- | ---: | ---: | ---: |
| Multipart upload + parse + SQLite insert | 100 rows x 5 columns; 10,159 file bytes | 0.039 s | 0.026 CPU-s | 622.7 MiB (0.4 MiB rise over phase start) |
| Multipart upload + parse + SQLite insert | 1,000 rows x 10 columns; 142,294 file bytes | 0.027 s | 0.015 CPU-s | 626.8 MiB (about 4.0 MiB rise over phase start) |
| Full small analysis | 100 rows x 5 columns; 3 generated concepts | 14.99 s | 16.56 CPU-s (1.11 cores average) | 732.0 MiB |
| Full medium analysis | 1,000 rows x 10 columns; 5 generated concepts | 15.19 s | 18.89 CPU-s (1.24 cores average) | 793.2 MiB |
| Results endpoint JSON | 1,000 documents and 5,000 score records; 1,033,479 response bytes | 0.266 s | 0.268 CPU-s | 794.9 MiB (4.6 MiB phase rise) |
| CSV export endpoint | Existing concept-summary CSV format; 1,635 response bytes | 0.216 s | 0.219 CPU-s | 796.4 MiB (1.5 MiB phase rise) |
| JSON export endpoint | Existing concept-summary JSON format; 704 response bytes | 0.013 s | 0.013 CPU-s | 796.4 MiB (no sampled rise; two samples) |
| Benchmark-wide high-water | Includes analysis, results and queued-work stages | — | — | 796.4 MiB sampled RSS |

Upload measurements include HTTP multipart parsing, CSV shape scan, pandas parsing, and SQLite storage but use compact generated fixtures; they do not model a near-limit 8 MiB file. The test client and API share one process, so the sample includes request-client buffers and is a conservative API-process measure. The analysis path ran the real LLooM draft, `gen`, scoring, session persistence, result construction, and export handlers. Chat/model answers and embedding vectors were deterministic local stubs; `get_embeddings`, UMAP, HDBSCAN, scoring dataframe construction, and result serialization ran as implemented. Thus these CPU and latency results represent local analysis work only, not provider latency, network time, or real embedding service cost. UMAP/clustering dominated the local analysis sample. The 1,000-row fixture took 15.2 seconds with about 1.24 CPU cores on average under a 2 CPU cap.

The results endpoint contains per-document text/metadata and score/rationale/evidence records and was about 0.99 MiB for this workload. Current CSV/JSON exports are concept-summary exports, which explains their smaller payloads; these are not full score-matrix exports. Peak increments during result loading and export were small, but result endpoint memory remained resident near the preceding 793 MiB analysis high-water. JSON export had only two RSS samples and its incremental peak is weak evidence. Tests and this run do not establish a worst case for 10,000 documents x 20 concepts; no serialized-result response cap was added.

Admission test details: while user A's small real local pipeline job was Running, a second run for A was rejected with 429; users B and C submitted concurrently from separate client threads. Exactly one received 200 and became Pending, and the other received 429 with `Retry-After: 30`. Both accepted jobs completed; no extra job was created for the rejected submissions. The contention test took 4.78 seconds including analysis, CPU was 2.87 CPU-s, and sampled process RSS was 796.4 MiB. This validates the in-process admission behavior in one API process, not multi-process coordination or Internet request contention.

For planning, a small demonstration should start at **2 vCPU and 2 GiB RAM**, with **4 vCPU and 4 GiB RAM** as a comfortable starting allocation and persistent disk sized for user uploads/results plus backup headroom. These recommendations are provisional. The 2 CPU / 2 GiB capped container completed both the 100-row and 1,000-row full local pipelines; sampled process RSS peaked at about 796 MiB and analysis used about 1.1 to 1.24 CPU cores on average. This supports 2 GiB as a plausible minimum for these sizes, with headroom for the web/proxy, operating system, larger uploads, provider clients and variance. Four GiB is a margin recommendation, not a measured requirement. Maximum-sized workloads, near-limit uploads, 10,000-row/20-concept analyses, multi-request active load, and real provider resource consumption were not benchmarked. Re-run on the intended host before fixing final resources. No hosting provider was selected; Render is one possible hosting option, not an LLooM requirement. Ephemeral storage is demo-only and loses projects/results on restart/replacement.

CPU caveat: the benchmark recorded total process CPU-seconds and calculated average cores used (CPU-seconds divided by wall time); it did not capture a reliable instantaneous per-stage peak percentage. The workload was constrained by a 2 CPU cgroup cap, which is the known upper bound. The analysis configuration requested the maximum target setting of 20; deterministic generation produced 3 concepts in the small case and 5 in the medium case.

## Windows CMD manual acceptance instructions (not performed for W9)

After setting the real deployment environment file outside the repository and obtaining approval for any real model call:

1. `docker compose --profile production up --build -d`
2. `docker compose ps` (API and web healthy; only Caddy publishes ports).
3. `curl.exe -I https://<host>/` and complete Google sign-in; confirm production cookies are Secure/HttpOnly/SameSite=Lax in browser developer tools.
4. Create a project and upload a small valid CSV/JSON; upload 5 files successfully, then verify 6 files, an >8 MiB file, and a >20 MiB request are rejected with clear errors and no partial database rows.
5. Try a 10,001-row, 51-column, >8,000-character selected text, >32 MiB selected text, concept count 0/21, and >500-character seed; verify each fails without truncation. Verify existing oversized datasets still open/delete and completed results remain accessible/exportable.
6. Start one analysis, then start another run for the same user and a different user; verify per-user and global admission rules, 429/`Retry-After`, polling, cancellation, retry, and restart recovery. Use the mocked-provider acceptance setup for automated work; do not send paid requests without separate approval.
7. Export existing completed data as both CSV and JSON. Back up with `deploy\backup.cmd <safe-name>.sqlite`, copy the backup off the volume, restore into an isolated volume, and verify projects/results plus credential key behavior.
8. `docker compose --profile production down` and restart without `-v`; confirm persistence. Never use `down -v` against the acceptance or development database volume.
