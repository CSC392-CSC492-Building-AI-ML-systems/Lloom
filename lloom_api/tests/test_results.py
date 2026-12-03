# B10: GET /runs/{id}/results and GET /runs/{id}/export
import csv
import io
import sys

import pandas as pd
import pytest
from fastapi.testclient import TestClient

import text_lloom.concept_induction as ci
from app.db import create_dataset, create_project, create_run, transaction
from authenticated_app import create_resource_test_app as create_app
from text_lloom.concept_induction import FAILED_SCORE

TIMESTAMP = "2026-11-26T12:00:00Z"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("LLOOM_DB_PATH", str(tmp_path / "test.db"))
    with TestClient(create_app()) as client:  # `with` runs startup, which creates the tables
        yield client


# Saves a project, a dataset and a run. B5's create-run endpoint doesn't exist yet,
# so the run (and its saved session) is written straight to the database.
def add_run(client, session=None, run_id="run-1", status="Completed"):
    with transaction(client.app.state.db_path) as connection:
        create_project(connection, project_id="project-1", name="P", description="",
                       created_at=TIMESTAMP, last_opened_at=TIMESTAMP, owner_user_id="test-user")
        create_dataset(connection, dataset_id="dataset-1", project_id="project-1", name="reviews.csv",
                       format="CSV", file_blob=b"", columns=[], text_columns=[], row_count=0,
                       sample_rows=[], id_column="doc_id", created_at=TIMESTAMP)
        create_run(connection, run_id=run_id, project_id="project-1", dataset_id="dataset-1", name="Run 1",
                   config={}, status=status, params={}, generation_estimate=None, score_estimate=None,
                   session_pickle=session.get_pkl_str() if session else None,
                   created_at=TIMESTAMP, updated_at=TIMESTAMP)
    return run_id


def results(client, session):
    response = client.get(f"/runs/{add_run(client, session)}/results")
    assert response.status_code == 200
    return response.json()


def concept_id(session, name):
    return next(c.id for c in session.concepts.values() if c.name == name)


def score(body, concept, doc):
    return next(s for s in body["scores"] if s["conceptId"] == concept and s["documentId"] == doc)


# /results ================================

def test_ids_and_text_column(client, scored_session):
    body = results(client, scored_session)
    assert body["projectId"] == "project-1"
    assert body["runId"] == "run-1"
    assert body["datasetId"] == "dataset-1"
    assert body["textColumn"] == "text"
    assert body["matchThreshold"] == 1


def test_failed_score_is_null_not_zero(client, scored_session):
    body = results(client, scored_session)
    food = concept_id(scored_session, "Food")
    assert score(body, food, "2")["score"] is None
    assert score(body, food, "1")["score"] == 0


def test_concepts(client, scored_session):
    body = results(client, scored_session)
    by_name = {c["name"]: c for c in body["concepts"]}
    assert set(by_name) == {"Delivery", "Food"}
    assert by_name["Delivery"]["description"] == "Deliveries are often late."
    assert by_name["Food"]["description"] == ""  # matched nothing, so no summary
    assert by_name["Delivery"]["inclusionCriteria"] == "Is it about delivery?"
    assert by_name["Delivery"]["exampleDocumentIds"] == ["1", "3"]


def test_inactive_concepts_are_left_out(client, scored_session):
    scored_session.concepts[concept_id(scored_session, "Food")].active = False
    body = results(client, scored_session)
    assert [c["name"] for c in body["concepts"]] == ["Delivery"]
    assert {s["conceptId"] for s in body["scores"]} == {concept_id(scored_session, "Delivery")}


def test_evidence(client, scored_session):
    body = results(client, scored_session)
    delivery = concept_id(scored_session, "Delivery")
    assert score(body, delivery, "1")["evidence"] == ["delivery was late"]
    assert score(body, delivery, "2")["evidence"] == []
    assert score(body, delivery, "1")["rationale"] == "because"


def test_successful_result_content_is_not_sanitized_as_diagnostics(client, scored_session):
    content = '<script>unusual text</script> Authorization: literal document content'
    delivery = concept_id(scored_session, "Delivery")
    scored_session.in_df.loc[0, "text"] = content
    scored_session.concepts[delivery].summary = content
    scored_session.results[delivery].loc[0, "rationale"] = content
    scored_session.results[delivery].loc[0, "highlight"] = content
    body = results(client, scored_session)
    assert body["documents"][0]["text"] == content
    assert next(c for c in body["concepts"] if c["id"] == delivery)["description"] == content
    assert score(body, delivery, "1")["rationale"] == content
    assert score(body, delivery, "1")["evidence"] == [content]


def test_documents_and_metadata(client, scored_session):
    body = results(client, scored_session)
    assert [d["id"] for d in body["documents"]] == ["1", "2", "3", "4", "5"]
    first = body["documents"][0]
    assert first["text"] == "The delivery was late."
    assert first["metadata"] == {"rating": 1, "source": "app"}  # not the text or ID column


def test_groupings(client, scored_session):
    groupings = {g["id"]: g for g in results(client, scored_session)["groupings"]}
    assert set(groupings) == {"rating", "source"}  # never the text or ID column

    rating = groupings["rating"]["slices"]
    assert 1 <= len(rating) <= 5
    assert all(s["kind"] == "numeric" and s["columnId"] == "rating" for s in rating)
    assert rating[0]["label"] == f"({rating[0]['lowerExclusive']}, {rating[0]['upperInclusive']}]"

    source = groupings["source"]["slices"]
    assert {(s["kind"], s["value"]) for s in source} == {("category", "app"), ("category", "web")}
    assert len({s["id"] for s in rating + source}) == len(rating + source)  # slice ids are unique


def test_free_text_column_gets_no_grouping(client, scored_session):
    # 11 different values: one slice per row would be useless
    scored_session.in_df = pd.DataFrame({
        "doc_id": [str(i) for i in range(11)],
        "text": ["Some text."] * 11,
        "note": [f"note {i}" for i in range(11)],
    })
    groupings = {g["id"] for g in results(client, scored_session)["groupings"]}
    assert "note" not in groupings


def test_missing_values(client, scored_session):
    scored_session.in_df["source"] = ["app", None, "app", "web", "app"]
    scored_session.in_df["rating"] = [1, None, 2, 2, 4]
    body = results(client, scored_session)
    assert body["documents"][1]["metadata"] == {"rating": None, "source": None}
    for grouping in body["groupings"]:
        kinds = [s["kind"] for s in grouping["slices"]]
        assert kinds.count("missing") == 1, grouping["id"]


def test_unicode_is_not_escaped(client, scored_session):
    delivery = concept_id(scored_session, "Delivery")
    scored_session.in_df.loc[0, "text"] = "Café delivery was late."
    scored_session.results[delivery].loc[0, "rationale"] = "Mentions the café"
    body = results(client, scored_session)
    assert body["documents"][0]["text"] == "Café delivery was late."
    assert score(body, delivery, "1")["rationale"] == "Mentions the café"


def test_run_with_no_session_is_409(client):
    run_id = add_run(client, session=None, status="Draft")
    assert client.get(f"/runs/{run_id}/results").status_code == 409


def test_draft_with_a_saved_session_is_409(client, scored_session):
    # B5 saves the draft's unscored session, so having a pickle doesn't mean having results
    run_id = add_run(client, scored_session, status="Draft")
    assert client.get(f"/runs/{run_id}/results").status_code == 409
    assert client.get(f"/runs/{run_id}/export?format=csv").status_code == 409


def test_unknown_run_is_404(client):
    assert client.get("/runs/nope/results").status_code == 404


def test_session_with_no_scores_returns_empty_scores(client, scored_session):
    scored_session.results = {}
    assert results(client, scored_session)["scores"] == []


# /export ================================

def test_export_csv(client, scored_session, monkeypatch, tmp_path):
    # As on a fresh checkout or in CI: the widget files were never built
    # concept_induction imports the widget through `.__init__`, a second copy of the
    # module, so patch the copy its MatrixWidget reads from
    monkeypatch.setattr(sys.modules[ci.MatrixWidget.__module__], "bundled_assets_dir", tmp_path)
    monkeypatch.delattr(ci.MatrixWidget, "_esm", raising=False)
    run_id = add_run(client, scored_session)
    response = client.get(f"/runs/{run_id}/export?format=csv")
    assert response.status_code == 200
    assert "attachment" in response.headers["content-disposition"]
    header = next(csv.reader(io.StringIO(response.text)))
    assert header == ["concept", "criteria", "summary", "rep_examples", "prevalence", "n_matches", "highlights"]


def test_export_json(client, scored_session):
    run_id = add_run(client, scored_session)
    response = client.get(f"/runs/{run_id}/export?format=json")
    assert response.status_code == 200
    assert "attachment" in response.headers["content-disposition"]
    assert {c["name"] for c in response.json()} == {"Delivery", "Food"}


def test_export_unknown_format_is_422(client, scored_session):
    run_id = add_run(client, scored_session)
    assert client.get(f"/runs/{run_id}/export?format=xml").status_code == 422


def test_export_run_with_no_session_is_409(client):
    run_id = add_run(client, session=None, status="Draft")
    assert client.get(f"/runs/{run_id}/export?format=csv").status_code == 409




# test for F3 fix, it tests the LLOOM dataset with an id and text only, making sure documents
# are still listed, and LLOOM WEB will not crash. 
def test_dataset_with_only_id_and_text_still_lists_its_documents(client, scored_session):
    scored_session.in_df = scored_session.in_df[["doc_id", "text"]]
    body = results(client, scored_session)
    assert [d["id"] for d in body["documents"]] == ["1", "2", "3", "4", "5"]
    assert all(d["metadata"] == {} for d in body["documents"])
    assert body["groupings"] == []



# Added more F3 tests, since one test would not check 

# Regression test, checks if dataset with extra col, passses them through as doc metadata,
# which it should.
def test_extra_columns_still_appear_in_document_metadata(client, scored_session):
    body = results(client, scored_session)
    metadata = body["documents"][0]["metadata"]
    assert "rating" in metadata and "source" in metadata

# Edge case: and ID + text data with single row, lists doc with empty metadata
def test_single_row_id_and_text_dataset_lists_its_document(client, scored_session):
    scored_session.in_df = scored_session.in_df[["doc_id", "text"]].head(1)
    body = results(client, scored_session)
    assert [d["id"] for d in body["documents"]] == ["1"]
    assert body["documents"][0]["metadata"] == {}
