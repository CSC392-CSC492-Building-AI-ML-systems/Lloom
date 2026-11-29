# Fixes from internal_docs/develop-review-fixes.md (§2, §3), plus exporting without the built widget files.
import json
import math
import sys

import pandas as pd
import pytest

import text_lloom.concept_induction as ci
import text_lloom.workbench as wb
from text_lloom.concept_induction import FAILED_SCORE, clean_score, format_scores, is_outlier


# §2: a failed score stays failed ================================

def test_clean_score_keeps_failed_score():
    assert math.isnan(clean_score(FAILED_SCORE, 1.0))
    assert math.isnan(clean_score(FAILED_SCORE, None))


@pytest.mark.parametrize("scores, expected", [
    ([0.0, 0.0], True),             # scored and matched nothing
    ([FAILED_SCORE, FAILED_SCORE], False),  # nothing scored: unknown, not an outlier
    ([0.0, FAILED_SCORE], False),   # the failed concept might have matched
    ([1.0, FAILED_SCORE], False),
])
def test_is_outlier_needs_every_concept_scored(scores, expected):
    row = pd.Series(scores, index=["A", "B"])
    assert is_outlier(row, ["A", "B"], 1.0) == expected


def test_failed_score_cell_is_blank():
    assert "nan" not in format_scores(FAILED_SCORE)


def test_vis_data_doesnt_count_failed_doc_as_outlier(scored_lloom):
    # Doc 3 matched nothing (an outlier). Now make its scores fail instead.
    for score_df in scored_lloom.results.values():
        score_df.loc[score_df["doc_id"] == "3", "score"] = FAILED_SCORE
    rows = json.loads(scored_lloom.vis_data()["data"])
    outlier_all = next(r for r in rows if r["concept"] == "Outlier" and r["id"] == "All")
    assert outlier_all["value"] == 0


# Export without the widget files ================================

def test_export_df_without_built_widget(scored_lloom, monkeypatch, tmp_path):
    # The backend never runs `npm run build`, so static/ may not exist
    # concept_induction imports the widget through `.__init__`, a second copy of the
    # module, so patch the copy its MatrixWidget reads from
    monkeypatch.setattr(sys.modules[ci.MatrixWidget.__module__], "bundled_assets_dir", tmp_path)
    monkeypatch.delattr(ci.MatrixWidget, "_esm", raising=False)
    df = scored_lloom.export_df()
    assert list(df.columns) == ["concept", "criteria", "summary", "rep_examples", "prevalence", "n_matches", "highlights"]


# §3: the score estimate's default batch size ================================

@pytest.fixture
def session(monkeypatch):
    monkeypatch.delenv("LLM_BASE_URL", raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "k")
    df = pd.DataFrame({"id": ["1", "2", "3"], "text": ["The delivery was late.", "Great food.", "Rude staff and cold food."]})
    return wb.lloom(df=df, text_col="text", id_col="id")


def test_score_estimate_defaults_to_score_batch_size(session):
    # score() uses batch_size=1, so a direct call should estimate the same thing
    assert session.estimate_score_cost(n_concepts=2) == session.estimate_score_cost(n_concepts=2, batch_size=1)

# Scaling with the number of concepts is tested in test_a2_cost_estimates.py
