# text_lloom: Python and notebook library

The original LLooM concept-induction library, reused by our FastAPI web application.
For the web demo, start with the [root README](../README.md); its Python installation uses
one virtual environment at the repository root, `.venv`. Notebook use has no SQLite settings
precedence: it uses explicit model overrides and library environment configuration.

## Notebook setup

After the [shared Python installation](../README.md#get-started), build the original Svelte
widgets **from the repository root**, separately from the Next.js frontend:

```text
npm ci
npm run build
```

This creates ignored `src/text_lloom/static` assets inside this package. Python imports and
the web pipeline work without them; notebook widget creation requires them. Activate the
root environment before starting a notebook (`call .venv\Scripts\activate.bat` in CMD,
`source .venv/bin/activate` on macOS/Linux), then run `jupyter lab`. Use the
[upstream getting-started guide](https://stanfordhci.github.io/lloom/about/get-started) or
[template notebook](https://colab.research.google.com/github/michelle123lam/lloom/blob/main/docs/public/nb/24_11_LLooM_GettingStartedTemplate_v1.ipynb).

## Provider environment

[../.env.example](../.env.example) lists developer variables. Copy it to an ignored `.env`
in the repository root (`copy .env.example .env` in CMD; `cp .env.example .env` elsewhere).
It is not autoloaded by the library: explicitly load that path in your notebook before
constructing a session, or use process-local variables. Restart the kernel after changes.
Never commit credentials. Backend saved settings do not configure standalone notebooks.

| Variables | Meaning |
|---|---|
| `OPENAI_API_KEY` | Default OpenAI mix when `LLM_BASE_URL` is blank/unset |
| `LLM_BASE_URL`, `LLM_API_KEY` | Developer OpenAI-compatible endpoint and credential |
| `LLM_MODEL`, `LLM_EMBED_MODEL` | Chat model for distill/synthesis/scoring, and embedding model |
| `LLM_CONTEXT_WINDOW` | Chat context token count for an unregistered model |
| `LLM_COST`, `LLM_EMBED_COST` | Input/output dollars per token; explicit `0,0` for local pricing |
| `LLM_RATE_LIMIT` | Integer `n_requests,wait_time_secs` request-start pacing |

Unknown models require explicit metadata; LLooM does not invent context, prices or limits.
Explicit partial model overrides remain supported. [Ollama instructions](../lloom_api/LOCAL_MODELS.md)
describe the same compatible-provider model construction, plus backend-specific precedence.
The default model mix and registry are unchanged; current provider availability must be checked.

## Diagnostics and testing

`text_lloom.errors` supplies fixed safe messages and scoped SDK logging protection. Model-call
exceptions use `SafeExecutionError` with a trusted category/retry flag; chat retries and missing
results are retained, embedding failures propagate, and cancellation remains control flow.
Successful text/evidence and intentional notebook displays are not sanitized as error diagnostics.
Custom providers must avoid unsafe printing/logging. See [security architecture](../internal_docs/web-architecture.md#security-boundary)
and [offline regression instructions](../internal_docs/testing.md), including widget asset setup.

## Original research resources

Attribution and the full BibTeX entry are in the [root citation](../README.md#citation).
The research prototype remains available on [PyPI](https://pypi.org/project/text_lloom/).
Installing the published package alone does not install this repository's web application.

| Example | Original resources |
|---|---|
| Political social media | [Case study](https://stanfordhci.github.io/lloom/examples/pol-soc-media.html), [notebook](https://colab.research.google.com/drive/1VRpKTv8TLQdQSb3yPIm7EO_AmeaL5qa2?usp=sharing) |
| Content moderation | [Case study](https://stanfordhci.github.io/lloom/examples/content-mod.html), [notebook](https://colab.research.google.com/drive/1kVgs-rhj83egnCdpEEfYcYJKzCGUGda8?usp=sharing) |
| HCI abstracts | [Case study](https://stanfordhci.github.io/lloom/examples/paper-abstracts.html), [notebook](https://colab.research.google.com/drive/13K7yQML9jjWIofYSQYNWDtnWE9QJRZvE?usp=sharing) |
| AI ethics | [Case study](https://stanfordhci.github.io/lloom/examples/ai-impact-statements.html), [notebook](https://colab.research.google.com/drive/1CenVNlaTJWBdk3BOeKaL3jX4Y4sK3MrW?usp=sharing) |

[Original workbench image](../docs/public/media/lloom_workbench_ui.png) |
[Original authors/project contact](https://stanfordhci.github.io/lloom/) | [License](../LICENSE)
