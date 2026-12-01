# Known limitations and follow-ups

This is a local, single-user course prototype. These notes preserve technical findings from
the integration reports; they are not claims that every edge case was reproduced anew for
the documentation change. Current implementation references are linked below.

## Models and execution

- **Target concepts is a heuristic, not an output limit.** In contributor Windows Ollama
  testing a target of two yielded eleven concepts. `auto_suggest_parameters` currently uses
  `floor(target / 3)` per-cluster synthesis concepts, so targets below three can produce zero.
  Prompts/model behavior may still generate concepts. Clamping/reworking this is a separate
  algorithmic follow-up, not a documentation or frontend workaround.
- The real Windows `llama3.1:8b` + `nomic-embed-text` pipeline completed with context 8192 and
  `OLLAMA_NUM_PARALLEL=1`, but slowly. A cold connection probe timed out; manual warming was
  useful. No quality comparison, controlled timing or specific RAM/VRAM minimum was verified.
- Unknown-model tokens use an approximate `cl100k_base` fallback. Chat truncation reserves
  1500 output tokens but does not enforce that as an output limit or account perfectly for
  system/template overhead. Embedding input limits differ; availability/dimensions are not
  verified by the tiny chat-only probe. Compatible endpoint support does not guarantee output
  formatting, quality or every provider's parameter compatibility.
- Provider SDK retries and LLooM retries can multiply latency. Failed/malformed chat calls
  may become missing intermediate results or unscored documents. A run fails only when it
  generates no concepts or more than half of its scores failed (F6); below that it completes,
  and the results page reports how many scores are unavailable. Cancellation is cooperative; in-flight requests may continue and completion can win.
  Cancellation-request state is not exposed persistently. Retry restarts the whole algorithm.
- Execution/retry uses effective settings at that time, which may differ from estimation or
  previous attempts. Estimates do not explicitly account for synthesis rounds/automatic review.
  Recorded spend adds up every attempt, including failed and cancelled ones. It misses calls
  still in flight when an attempt failed or was cancelled, and any attempt cut off by a server
  restart. No independent frontend live-spending calculation exists.
- Execution provider metadata distinguishes official OpenAI from `other`; it does not identify
  which compatible provider or embedding model was used. Pending retries can show the prior
  attempt's last recorded chat model. Defaults/registry are unchanged; provider model lifecycle
  migration requires separate verification, not assumed metadata/pricing.
- Startup marks interrupted jobs Failed. There is no resume-from-checkpoint or automatic retry,
  draft deletion/idempotency endpoint, optimistic edit revision, or old-schema migration.
  Concurrent edits are last-write-wins. Preserve old DBs/backups; use a new isolated path
  rather than attempting destructive schema resets.

## Datasets and results

- ZIP is rejected. There is no separate concept-selection stage; execution scores all
  generated concepts. Advanced model settings are not exposed. Outlier Details is derived
  from complete result scores and is available only when the run has active concepts and
  analyzed documents.
- Client CSV/JSON validation approximates pandas; local Valid is not guaranteed server
  acceptance. Unattributed backend errors cannot safely be assigned to a guessed file.
- Uploads/JSON validation buffer complete content; there is no application upload cap.
  Huge files can exhaust memory. Automatic document IDs use `lloom_id` and can collide with
  a source column. Missing text is dropped; an empty preprocessed dataset can fail estimation.
- Keep ID and text columns distinct and IDs unique. Duplicate IDs or score records make
  associations ambiguous and are rejected by the frontend; selecting the same ID/text column
  can produce duplicate internal columns and export failures.
- A session with only ID/text columns has a result serialization path that can yield no
  documents; the demo includes categorical metadata. This was recorded in the earlier local
  guide and remains a backend follow-up, not a newly verified result of this docs change.
- The earlier local guide recorded merged concepts losing scores during automatic review.
  Keep this as a reproduction/fix follow-up; the demo starts with review off, not a claim
  that review is universally broken or that disabling it proves scoring correctness.
- Null/absent scores are Unscored, never confirmed non-matches. Prevalence uses all analyzed
  result documents; coverage communicates missing scores. Outliers require complete scoring.
  Concepts overlap and empty/zero-match/completely-unscored states are distinct.
- Backend grouping can fail on nested object/array metadata, omit mixed/missing categorical
  columns, coerce booleans into numeric bins, or emit misleading Missing slices for constants.
  Frontend flags recognizable unsupported groupings rather than inventing replacement bins.
  Groupings have up to five numeric bins or categories for columns with at most ten distinct
  values; ID/text are excluded. Provenance fields remain absent from real responses.

## Exports and scale

- Exports are whole-run concept summaries, not document-level results or filtered tables.
  Incomplete score tables may make export fail. Native CSV omits zero-match concepts whereas
  native JSON can include them. Frontend faithfully forwards native bytes rather than repairing.
- Existing isolated results tests reproduce a header-only native CSV for non-ASCII document
  IDs despite positive API matches. Unicode conversion/representative-highlight selection
  also differ between library export paths. A successful HTTP/download does not certify
  semantic completeness. The demo uses simple ASCII IDs but is not an export-quality benchmark.
- Complete sessions/results are loaded without server-side result pagination/filtering.
  Initial transfer, validation/indexing and matrix aggregation remain costs. Client indexing
  avoids repeated score scans, and tables paginate, but this does not make arbitrarily large
  result collections cheap. Backend export generation and browser download buffers use memory
  proportional to content. See [performance evidence](testing.md#performance-evidence-and-final-review).

## Security and deployment

- No authentication, per-user isolation, spending quotas or public-service abuse protection.
  SQLite credentials are plaintext and application-wide. CORS is not authorization. Hosted
  localhost would mean the server, not a visitor's computer; arbitrary provider endpoint UI
  configuration is not supported and would require SSRF/network-boundary design.
- Issue #52 protects current execution diagnostics, persistence and API/browser error paths;
  it does not erase historical records/log archives. Custom providers/handlers/debug tooling
  must follow the [safe logging contract](web-architecture.md#security-boundary).
- Public hosting, secure multi-user secret storage, access control, resource/concurrency/spending
  limits and provider/network policy belong to a separate deployment backlog.

For implementation details see [web architecture](web-architecture.md); for reproducible
controlled/isolated checks see [testing](testing.md). Manual real-provider observations are
separate from offline fixture/fake-provider evidence.
