# Real web demonstration with Ollama

This runs the complete [LLooM Web workflow](../lloom_web/README.md#workflow) using local inference,
not fixtures. Contributor manual testing on Windows completed a real run with `llama3.1:8b`
and `nomic-embed-text`, context 8192 and one parallel request. Execution was slow. No hardware
minimum, quality comparison or repeatable timing benchmark was established.

## Prerequisites

Complete the [root Python/resource setup](../README.md#get-started) and install
[Ollama](https://ollama.com/download). Allow disk space for both models and enough RAM/VRAM
for weights, context and runtime overhead. Hardware acceleration depends on your system;
see [Windows support](https://docs.ollama.com/windows). This guide uses local model tags,
not Ollama cloud models. The model downloads below require internet; inference is local.

Use ports 11434 (Ollama), 8000 (FastAPI) and 3000 (Next.js). Stop a conflicting server or
coordinate all dependent URLs; do not kill unrelated processes.

## 1. Start Ollama with the intended context

Ollama may already be running after installation. **Quit it from the Windows system tray**
before starting a manually configured server. Killing only `ollama.exe` may let the background
application restart it; this was observed during Windows testing. Do not start a second server
on an occupied port. These commands use process-local variables, not `setx` or global changes.

Windows CMD, terminal A:

```cmd
ollama --version
set "OLLAMA_HOST=127.0.0.1:11434"
set "OLLAMA_CONTEXT_LENGTH=8192"
set "OLLAMA_NUM_PARALLEL=1"
ollama serve
```

macOS/Linux equivalent (quit the macOS app or stop your managed service first):

```bash
OLLAMA_HOST=127.0.0.1:11434 OLLAMA_CONTEXT_LENGTH=8192 OLLAMA_NUM_PARALLEL=1 ollama serve
```

Keep terminal A open. The OpenAI-compatible API has no standard request field to set
Ollama's context; the server setting must match LLooM's configured chat context.
See [Ollama compatibility](https://docs.ollama.com/api/openai-compatibility).

## 2. Pull models and optionally warm chat

In a second terminal, on either OS:

```text
ollama pull llama3.1:8b
ollama pull nomic-embed-text
ollama list
ollama show llama3.1:8b
ollama show nomic-embed-text
```

Downloads are one-time setup unless the tags change. The two models have different input
limits; a chat context of 8192 does not establish embedding input capacity.

The ten-second backend connection probe initially timed out in Windows testing. A useful
troubleshooting step is to warm chat immediately before testing in the UI:

```text
ollama run llama3.1:8b "Reply with OK."
ollama ps
```

This performs real local inference. It is not part of offline automated tests. `ollama ps`
helps inspect the loaded model, processor placement and context on your installation.

## 3. Start an isolated backend

From the repository root in terminal B, Windows CMD:

```cmd
call .venv\Scripts\activate.bat
set "PYTHONUTF8=1"
set "TIKTOKEN_CACHE_DIR=%CD%\.playwright-mcp\b4-token-cache"
set "OPENAI_API_KEY="
set "LLM_BASE_URL=http://127.0.0.1:11434/v1/"
set "LLM_API_KEY=ollama"
set "LLM_MODEL=llama3.1:8b"
set "LLM_EMBED_MODEL=nomic-embed-text"
set "LLM_CONTEXT_WINDOW=8192"
set "LLM_COST=0,0"
set "LLM_EMBED_COST=0,0"
set "LLM_RATE_LIMIT=1,1"
set "LLOOM_DB_PATH=%CD%\lloom_api\lloom-ollama-demo.db"
python -m uvicorn app.main:app --app-dir lloom_api --host 127.0.0.1 --port 8000
```

macOS/Linux equivalent, from the root:

```bash
source .venv/bin/activate
export PYTHONUTF8=1 TIKTOKEN_CACHE_DIR="$PWD/.playwright-mcp/b4-token-cache"
unset OPENAI_API_KEY
export LLM_BASE_URL=http://127.0.0.1:11434/v1/ LLM_API_KEY=ollama
export LLM_MODEL=llama3.1:8b LLM_EMBED_MODEL=nomic-embed-text
export LLM_CONTEXT_WINDOW=8192 LLM_COST=0,0 LLM_EMBED_COST=0,0
export LLM_RATE_LIMIT=1,1
export LLOOM_DB_PATH="$PWD/lloom_api/lloom-ollama-demo.db"
python -m uvicorn app.main:app --app-dir lloom_api --host 127.0.0.1 --port 8000
```

`ollama` is a dummy API-key value required by the client, ignored by local Ollama. Prices are
per token; explicit zero pricing makes estimated/reported successful costs zero, not unavailable.
`1,1` is conservative request-start pacing, not a hard cap on in-flight calls. This pacing
recommendation is not claimed as the exact setting of the earlier successful manual run.

This database is ignored and separate from `lloom.db` and `lloom-openai-demo.db`. If the named
Ollama database already contains saved OpenAI settings, use a new filename, such as
`lloom-ollama-demo-2.db`. **Saved UI settings win over every environment variable.** There is
no reset endpoint; changing environment settings alone cannot override that saved row.
Never delete useful projects/databases to resolve precedence.

## 4. Finish entirely in the web UI

Start the [frontend](../lloom_web/README.md#local-development-without-docker) in terminal C and open
http://localhost:3000/settings/models. Expect read-only developer configuration with
`llama3.1:8b`, a local base URL, and **Credential configured**. Choose **Test Connection**
without changing configuration. Do not choose Configure OpenAI instead and save unless
switching that database intentionally. Follow the [LLooM Web workflow](../lloom_web/README.md#workflow)
through upload, draft, explicit start, progress, results and exports. No manual execution or
results API calls are required.

Optional metadata diagnostic (no inference):

```text
curl http://127.0.0.1:8000/settings/models
```

Use `curl.exe` in Windows CMD if needed. Expect `provider: "other"`, `model: "llama3.1:8b"`
and `hasKey: true`. If testing via Swagger instead of UI, leave the connection-test body
absent; its example body tests OpenAI. A chat probe does not test embeddings or JSON compliance.

## Troubleshooting and switching back

- Probe timeout: warm chat, check server/context with `ollama ps`, then retry explicitly.
  A slow cold start is not proof of incompatibility.
- Draft failure: check the effective provider, installed tokenizer/NLTK resources and selected
  text column. UTF-8 output is needed for Python's Unicode progress messages on Windows.
- Slow run: wait for authoritative progress. There is no ETA; CPU/GPU, context, generated
  concept count, repeated scoring and model loading all affect latency.
- The requested target is a heuristic, not an output limit. A target of two produced eleven
  concepts in manual testing; small targets can yield zero concepts per cluster in the
  parameter heuristic. This is an [algorithm follow-up](../internal_docs/known-limitations.md#models-and-execution), not fixed here.
- Incomplete scores and export/grouping edge cases remain; use the example's distinct ID,
  text and metadata columns and read [known limitations](../internal_docs/known-limitations.md).

To return to OpenAI, stop FastAPI and follow its [OpenAI startup](README.md#openai-demo), using
the separate OpenAI database. To return to Ollama, restart with the settings/path above.
Environment changes require restart. Closing these terminals discards their process variables;
no global credentials/settings or existing databases need to be deleted. Projects are visible
only in the database currently selected; reload the browser after switching. Stop the manually
started Ollama server when finished.
