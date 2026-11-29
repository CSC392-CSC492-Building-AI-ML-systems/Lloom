# Run the backend on a local model (Ollama)

Runs the whole pipeline on your own machine, with no API cost. The backend already
supports this through the developer `LLM_*` settings. You don't need an OpenAI key.

## 1. Install

- Install [Ollama](https://ollama.com), then pull a chat model and an embedding model
  (about 5 GB in total):

  ```bash
  ollama pull llama3.1:8b
  ollama pull nomic-embed-text
  ```

- Give Ollama a larger context window. It cuts off long prompts silently otherwise.
  Set `OLLAMA_CONTEXT_LENGTH=8192`, then restart Ollama:
  - Windows (PowerShell): `setx OLLAMA_CONTEXT_LENGTH 8192`, then quit Ollama from the
    tray icon and open it again
  - macOS: `launchctl setenv OLLAMA_CONTEXT_LENGTH 8192`, then restart the Ollama app
  - Linux, or running it by hand: `OLLAMA_CONTEXT_LENGTH=8192 ollama serve`
- From the repo root, with your Python (3.10+) virtualenv active:

  ```bash
  pip install -e ./text_lloom -e "./lloom_api[dev]"
  ```

## 2. Settings

Put this in `.env` in the **repo root** (git ignores it):

```
LLM_BASE_URL=http://localhost:11434/v1/
LLM_API_KEY=ollama
LLM_MODEL=llama3.1:8b
LLM_EMBED_MODEL=nomic-embed-text
LLM_CONTEXT_WINDOW=8192
LLM_COST=0,0
LLM_EMBED_COST=0,0
LLM_RATE_LIMIT=1000,0
LLOOM_DB_PATH=lloom_local.db
```

All of them are needed. `LLM_API_KEY` can be any text. `LLOOM_DB_PATH` gives local
testing its own database (see the warning below).

## 3. Start the backend

```bash
cd lloom_api
uvicorn app.main:app --reload --env-file ../.env
```

The server does not read `.env` without `--env-file`. A variable already set in your
shell wins over the file.

On Windows, run `$env:PYTHONUTF8 = "1"` (PowerShell) first. LLooM prints characters
like `✅`, and a job fails if the server's output can't encode them.

## 4. Check the connection

Open http://127.0.0.1:8000/docs.

1. `GET /settings/models` should show `"provider": "other"` and `"model": "llama3.1:8b"`.
2. `POST /settings/models/test` should return `"ok": true`. Send it with **no request
   body**: clear the example that `/docs` fills in, or it tests OpenAI instead.

> **Warning: saved settings win over `.env`.** If you press **Save Settings** in the web
> app (or call `PUT /settings/models`), that database now uses OpenAI and ignores the
> `LLM_*` lines. There is no route to remove saved settings. Delete the database file,
> or point `LLOOM_DB_PATH` at a new one.

## 5. Do a full run

Start with a small file: about 10 rows and 3 target concepts. Give it **an extra column**
besides the ID and the text (see known problems).

The web app can create the project and the draft run. Starting a run, progress and
results aren't connected to the backend yet, so do those in `/docs`.

| Step | Route |
|---|---|
| Upload a CSV or JSON file | `POST /projects` (or the web app) |
| Get the project and dataset IDs | `GET /projects/{project_id}` |
| Create a draft run | `POST /projects/{project_id}/runs` (or the web app) |
| Start it (returns `jobId`) | `POST /runs/{run_id}/start` |
| Watch progress | `GET /jobs/{job_id}` |
| See the results | `GET /runs/{run_id}/results` |

Request body for the draft run (change the IDs and column names to yours):

```json
{
  "datasetId": "<dataset id>",
  "textColumn": "text",
  "documentIdColumn": "id",
  "targetConcepts": "3",
  "seedPhrase": "",
  "synthesisRounds": 1,
  "automaticReview": false
}
```

To run the web app: in `lloom_web`, run `npm ci`, then `npm run dev` (Node 20.9+), and
open http://localhost:3000.

## What to expect

- Costs show as `0`.
- It is slow. On one test machine, 8 rows took 2 to 3 minutes. Scoring makes one call
  per row for each concept, so time grows quickly with more rows.
- A small local model gives rougher concepts than OpenAI's. Use it to test that the
  app works, not to judge the quality of results.

## Switching to OpenAI

Remove or blank `LLM_BASE_URL`, set `OPENAI_API_KEY`, and use a different
`LLOOM_DB_PATH`. Then restart the backend.

## Known problems (as of 2026-11-28)

- **Results show no documents** if the file has only an ID column and a text column.
  Workaround: add any third column.
- **A merged concept can lose its scores** in the results. This happens in the review
  step. Workaround: set `automaticReview` to `false`.
