# Develop Review: Errors & Fixes

> **Historical review record.** These findings describe an earlier `develop` baseline. Some items were fixed in subsequent work. Consult the current [architecture](web-architecture.md), [known limitations](known-limitations.md), and implementation/tests before treating any item below as open.

Issues raised in the mentor's review of `develop`, checked against the code.

## 1. CI `api` job doesn't install `text_lloom`

**Problem:** `.github/workflows/ci.yml`'s `api` job only runs `pip install -e "lloom_api[dev]"`. The first backend test that imports `text_lloom` will fail with `ModuleNotFoundError`. Installing `text_lloom` alone isn't enough either, because its `__init__.py` reads the built widget JS from `static/` at import time.

**Fix:** Make `api` depend on `frontend`, download the `static` artifact, and install both packages:
```yaml
api:
  needs: frontend
  runs-on: ubuntu-latest
  steps:
    - uses: actions/checkout@v4
    - uses: actions/download-artifact@v4
      with:
        name: static
        path: text_lloom/src/text_lloom/static
    - uses: actions/setup-python@v5
      with:
        python-version: "3.11"
        cache: pip
        cache-dependency-path: lloom_api/pyproject.toml
    - run: pip install -e text_lloom -e "lloom_api[dev]"
    - run: pytest lloom_api/tests
```

## 2. Failed scores still shown as "no match"

**Problem:** C1 stores failed LLM scores as `NaN` (`FAILED_SCORE`) instead of `0`. But `clean_score` (`concept_induction.py:1231`) converts `NaN` back to `0.0`:
```python
if pd.isna(x):
    return 0.0
```
Every user-facing path goes through it via `build_vis_data`:
- `vis_data()` (matrix, PR #28)
- `export_df()` (CSV)
- `is_outlier()` (a doc where every concept failed is labelled an outlier)

The user therefore still sees a failure as "no match".

**Fix:** Fix it in `clean_score` so all callers get it. Keep `NaN` instead of returning `0.0`, then make the matrix counts, the outlier check and the export handle `NaN` as "failed".
**Open decision (team):** how a failed score should be displayed (blank, greyed out, or a separate "failed" label).

## 3. Score cost estimate is too low

**Problem:** `estimate_score_cost` (`workbench.py:281`, PR #24):
- Counts each document's input tokens once, even though scoring sends every document once per concept.
- Defaults to `batch_size=5`, but `score()` uses `batch_size=1`. `score()` passes its own value through, so this only affects direct calls, such as a backend cost-preview endpoint.

Example: 100 docs, 3 concepts, about 186k real input tokens.

| Called from | Estimated input | Share of the real 186k |
|---|---|---|
| `score()` | ~62k | about 1/3 |
| a direct call with the default `batch_size=5` | ~28k | about 15% |

**Fix:**
```python
def estimate_score_cost(self, n_concepts=None, batch_size=1, ...):
    ...
    score_in_tokens = n_concepts * (all_doc_tokens + n_batches * (score_prompt_tokens + est_concept_tokens))
```
Update the expected values in `text_lloom/tests/test_a2_cost_estimates.py`.
