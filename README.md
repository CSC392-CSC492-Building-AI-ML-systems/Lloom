# LLooM Web

LLooM discovers natural-language concepts in text collections and scores documents against
them. This course project adds a persistent web workflow to the original
[LLooM research prototype](https://stanfordhci.github.io/lloom/): projects and datasets, model
settings, draft configuration and estimates, execution/cancellation/retry, progress, Concept
Explorer, document evidence, metadata slices, and CSV/JSON concept-summary exports.

The original LLooM work is by **Michelle S. Lam, Janice Teoh, James Landay, Jeffrey Heer,
and Michael S. Bernstein**, presented at CHI 2024. See the
[paper](https://hci.stanford.edu/publications/2024/Lam_LLooM_CHI24.pdf),
[upstream repository](https://github.com/michelle123lam/lloom),
[examples](https://stanfordhci.github.io/lloom/examples/pol-soc-media.html), and [citation](#citation).

## Choose a demonstration mode

| Mode | What runs | Start here |
|---|---|---|
| Illustrative fixtures | Next.js only; synthetic data and simulated execution; no model calls | [Fixture demo](lloom_web/README.md#fixture-demo) |
| Ollama | Real frontend, FastAPI, SQLite and local inference | [Local model setup](lloom_api/LOCAL_MODELS.md) |
| OpenAI | Real frontend, FastAPI, SQLite and paid provider requests | [OpenAI setup](lloom_api/README.md#openai-demo) |

A real Windows Ollama run with `llama3.1:8b` and `nomic-embed-text` completed successfully
in contributor manual testing, but was slow. This is workflow evidence, not a quality,
latency or hardware benchmark. No new real-provider tests were run for this documentation.
OpenAI is integrated; check current model/account availability before a paid demo.

## Architecture and prerequisites

`Browser -> Next.js (lloom_web) -> FastAPI (lloom_api) -> text_lloom -> model provider`

SQLite stores projects, uploaded datasets, drafts, jobs and successful sessions. Next.js
uses a server-only API client and scoped handlers; credentials stay on the backend.
Explicit fixture projects remain separate and never replace failed backend requests.

- Git, Node.js **20.9+** and npm (Node 22 was used in prior frontend verification).
- Real modes also need Python **3.10+**; **3.11 is recommended**, matching Python CI.
  Scientific dependencies may require build tools if wheels are unavailable.
- Internet for initial dependencies, tokenizer data, fonts and model downloads.
  Ollama uses downloaded local models; OpenAI needs an API key and funds.
- Ports: **3000** web, **8000** FastAPI, **11434** Ollama. Automated tests use **3001/8001**.

This local course prototype has **no authentication or per-user data isolation**.
Keep it private, use non-sensitive demo data, and do not expose it as a public service.

## Get started

```text
git clone https://github.com/CSC392-CSC492-Building-AI-ML-systems/Lloom.git
cd Lloom
git switch develop
```

For fixtures, skip Python and follow the [frontend quick start](lloom_web/README.md#setup).
For either real mode, run these from the repository root. All guides recommend one virtual
environment at **`Lloom/.venv`**; existing environments need not be moved or deleted.

Windows **CMD**:

```cmd
python -m venv .venv
call .venv\Scripts\activate.bat
python -m pip install -e ./text_lloom -e "./lloom_api[dev]"
set "TIKTOKEN_CACHE_DIR=%CD%\.playwright-mcp\b4-token-cache"
python -c "import tiktoken; tiktoken.get_encoding('cl100k_base'); tiktoken.get_encoding('o200k_base')"
python -m nltk.downloader punkt_tab
```

macOS/Linux (bash/zsh):

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -e ./text_lloom -e './lloom_api[dev]'
export TIKTOKEN_CACHE_DIR="$PWD/.playwright-mcp/b4-token-cache"
python -c "import tiktoken; tiktoken.get_encoding('cl100k_base'); tiktoken.get_encoding('o200k_base')"
python -m nltk.downloader punkt_tab
```

These provision static resources, not inference; the cache is ignored by Git. The root npm
project builds notebook widgets and is **not required for the web demo**. Next, start the
[Ollama backend](lloom_api/LOCAL_MODELS.md) or [OpenAI backend](lloom_api/README.md#openai-demo),
then the [frontend in another terminal](lloom_web/README.md#setup). Keep the servers running.

## Real UI walkthrough

1. Open http://localhost:3000/settings/models. Confirm the intended provider and **Test
   Connection**. For OpenAI enter/save your own key; Ollama stays developer-configured.
2. Return Home, choose **New project**, and upload
   [examples/customer-feedback.csv](examples/customer-feedback.csv): eight fictional comments,
   unique `id` values, `text`, and categorical `channel` metadata.
3. Choose **New Run**. Select `text` as text column and `id` as document ID. Try target **3**,
   **1** synthesis round and automatic review **off**. These are starting suggestions, not
   guaranteed output counts or measured optimal settings.
4. Choose **Next** to save a draft and view its estimate. Refresh Review to verify persistence.
   Editing updates the same draft ID.
5. Explicitly select **Start Run**. Ollama may take several minutes or longer; OpenAI incurs
   charges. Refresh/navigation does not cancel execution. Cancellation is cooperative; retry
   restarts generation/scoring and can incur additional charges.
6. Choose **View Results** on completion. Inspect prevalence/coverage, group by `channel`,
   open Concept Details (Matches, Non-matches, Unscored), and inspect a document's evidence.
7. Export **CSV** and **JSON** whole-run concept summaries; filters do not change exports.
   Return to the workspace/Home and reopen the persisted project and run.

Missing scores are unavailable, not zero. Concepts overlap. Estimates are approximate;
actual cost covers successful execution and may omit failed/cancelled charges.
Read [known limitations](internal_docs/known-limitations.md) before interpreting results/exports.

## Developer documentation

- [Frontend setup and fixture URLs](lloom_web/README.md)
- [Backend configuration, API docs and security](lloom_api/README.md)
- [Ollama setup and troubleshooting](lloom_api/LOCAL_MODELS.md)
- [Python/notebook package](text_lloom/README.md) and [license](LICENSE)
- [Architecture and contracts](internal_docs/web-architecture.md)
- [Reproducible offline regression testing](internal_docs/testing.md)
- [Internal documentation index and specifications](internal_docs/README.md)

## Citation
If you find this work useful to you, we'd appreciate you citing our paper!
```
@article{lam2024conceptInduction,
    author = {Lam, Michelle S. and Teoh, Janice and Landay, James and Heer, Jeffrey and Bernstein, Michael S.},
    title = {Concept Induction: Analyzing Unstructured Text with High-Level Concepts Using LLooM},
    year = {2024},
    isbn = {9798400703300},
    publisher = {Association for Computing Machinery},
    address = {New York, NY, USA},
    url = {https://doi.org/10.1145/3613904.3642830},
    doi = {10.1145/3613904.3642830},
    booktitle = {Proceedings of the 2024 CHI Conference on Human Factors in Computing Systems},
    articleno = {933},
    numpages = {28},
    location = {Honolulu, HI, USA},
    series = {CHI '24}
}
```
