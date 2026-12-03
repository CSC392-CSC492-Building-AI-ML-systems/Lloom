# B5: draft runs, their cost estimate, and reading a run back
# B7: starting a run (generate, then score)
import asyncio
from concurrent.futures import ThreadPoolExecutor
import pickle
import threading
import time
from functools import partial
from types import SimpleNamespace

import pandas as pd
import pytest
import text_lloom.concept_induction as ci
import text_lloom.workbench as wb
from fastapi.testclient import TestClient
from text_lloom.concept_induction import FAILED_RATIONALE, FAILED_SCORE, SCORE_DF_OUT_COLS
from text_lloom.errors import MESSAGES

from app.db import create_dataset, create_job, create_project, get_run, transaction, update_run_state, update_run_status
from authenticated_app import create_resource_test_app as create_app, get_models
from app.settings import close_models
from app.runs import request_draft

TIMESTAMP = "2026-11-26T12:00:00+00:00"
CSV = b"doc_id,text,rating\n1,The delivery was late.,1\n2,Great food.,5\n3,Rude staff and cold food.,2\n"


# A fresh app and database with one project and one CSV dataset (inserted directly, no upload)
@pytest.fixture
def client(monkeypatch, tmp_path, fake_models):
    monkeypatch.setenv("LLOOM_DB_PATH", str(tmp_path / "runs.db"))
    with TestClient(create_app(get_models=fake_models)) as client:
        with transaction(client.app.state.db_path) as connection:
            create_project(connection, project_id="p1", name="Reviews", description="",
                           created_at=TIMESTAMP, last_opened_at=TIMESTAMP, owner_user_id="test-user")
            create_dataset(connection, dataset_id="d1", project_id="p1", name="reviews.csv", format="CSV",
                           file_blob=CSV, columns=["doc_id", "text", "rating"], text_columns=["text"],
                           row_count=3, sample_rows=[], id_column=None, created_at=TIMESTAMP)
        yield client


# A valid RunConfiguration, as the frontend sends it
def config(**changes):
    return {"datasetId": "d1", "textColumn": "text", "documentIdColumn": "doc_id", "targetConcepts": "6",
            "seedPhrase": "", "synthesisRounds": 1, "automaticReview": True, **changes}


def create_draft(client, **changes):
    return client.post("/projects/p1/runs", json=config(**changes)).json()


def set_status(client, run_id, status):
    with transaction(client.app.state.db_path) as connection:
        update_run_status(connection, run_id=run_id, status=status, previous_status="Draft", updated_at=TIMESTAMP)


def test_create_returns_a_draft_with_an_estimate(client):
    response = client.post("/projects/p1/runs", json=config())
    assert response.status_code == 201
    run = response.json()
    assert run["status"] == "Draft"
    assert run["name"] == "Run 1 — reviews.csv"
    assert run["estimatedCost"] > 0


def test_unknown_text_column_returns_422(client):
    response = client.post("/projects/p1/runs", json=config(textColumn="missing"))
    assert response.status_code == 422
    assert response.json()["detail"] == {"textColumn": "Select a text column from this dataset."}


def test_patch_changes_the_configuration_and_estimate(client):
    run = create_draft(client)
    response = client.patch(f"/runs/{run['id']}", json=config(targetConcepts="12"))
    assert response.status_code == 200
    patched = response.json()
    assert patched["configuration"]["targetConcepts"] == "12"
    assert patched["estimatedCost"] > run["estimatedCost"]
    assert patched["name"] == run["name"]


def test_patch_on_a_started_run_returns_409(client):
    run = create_draft(client)
    set_status(client, run["id"], "Running")
    assert client.patch(f"/runs/{run['id']}", json=config()).status_code == 409


def test_get_returns_the_run_before_any_job(client):
    run = create_draft(client)
    response = client.get(f"/runs/{run['id']}")
    assert response.status_code == 200
    body = response.json()
    assert body["id"] == run["id"]
    assert body["projectId"] == "p1"
    assert body["latestJob"] is None
    assert body["model"] is None
    assert body["actualCost"] is None


def test_project_lists_the_run_with_its_costs(client):
    run = create_draft(client)
    listed = client.get("/projects/p1").json()["runs"][0]
    assert listed["id"] == run["id"]
    assert listed["estimatedCost"] > 0
    assert listed["actualCost"] is None


def test_completed_run_returns_its_actual_cost(client):
    run = create_draft(client)
    set_status(client, run["id"], "Completed")
    with transaction(client.app.state.db_path) as connection:
        update_run_state(connection, run_id=run["id"], generation_estimate=None, score_estimate=None,
                         session_pickle=None, cost_so_far=0.12, elapsed_seconds=None, updated_at=TIMESTAMP)
    assert client.get(f"/runs/{run['id']}").json()["actualCost"] == 0.12


def test_no_id_column_uses_lloom_id(client):
    run = create_draft(client, documentIdColumn="")
    with transaction(client.app.state.db_path) as connection:
        session = pickle.loads(get_run(connection, run["id"])["session_pickle"])
    assert session.doc_id_col == "lloom_id"
    assert list(session.in_df["lloom_id"]) == ["0", "1", "2"]


def test_unpriced_models_have_no_estimate(client, fake_models):
    # e.g. a local model with no price: the estimate is unavailable, not 0
    def unpriced_models():
        models = fake_models()
        for model in models.values():
            model.cost = None
        return models

    client.app.state.get_models = unpriced_models
    assert create_draft(client)["estimatedCost"] is None


def saved_session(client, run_id):
    with transaction(client.app.state.db_path) as connection:
        return pickle.loads(get_run(connection, run_id)["session_pickle"])


# Starts the run and waits for its job to finish
def start_and_wait(client, run_id):
    response = client.post(f"/runs/{run_id}/start")
    assert response.status_code == 200
    job_id = response.json()["jobId"]
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        job = client.get(f"/jobs/{job_id}").json()
        if job["status"] in ("Completed", "Failed", "Cancelled"):
            return job
        time.sleep(0.02)
    raise AssertionError("the job did not finish")


# The fake steps cost nothing, so give the draft's session a cost: every attempt
# starts from it, so each one spends `cost`. Otherwise the saved total would be 0,
# which is also what an unsaved cost looks like.
def draft_that_costs(client, cost):
    run = create_draft(client)
    session = saved_session(client, run["id"])
    session.cost = {"earlier": cost}
    with transaction(client.app.state.db_path) as connection:
        update_run_state(connection, run_id=run["id"], generation_estimate=None, score_estimate=None,
                         session_pickle=pickle.dumps(session), cost_so_far=None, elapsed_seconds=None,
                         updated_at=TIMESTAMP)
    return run


def test_start_generates_scores_and_records_the_results(client, fake_run):
    run = draft_that_costs(client, 0.25)

    assert start_and_wait(client, run["id"])["status"] == "Completed"

    session = saved_session(client, run["id"])
    assert len(session.concepts) > 0
    assert set(session.results) == set(session.concepts)  # every concept was scored

    body = client.get(f"/runs/{run['id']}").json()
    assert body["status"] == "Completed"
    assert body["actualCost"] == sum(session.cost.values()) == 0.25
    assert body["model"] == {"provider": "openai", "model": "default"}
    listed = client.get("/projects/p1").json()["runs"][0]
    assert listed["concepts"] == len(session.concepts)

    # A completed run can't be started again, and an unknown one doesn't exist
    assert client.post(f"/runs/{run['id']}/start").status_code == 409
    assert client.post("/runs/missing/start").status_code == 404


# F5: generation can make more concepts than the target; only the best `target` are kept and scored
def test_extra_concepts_are_cut_to_the_target(client, fake_run, monkeypatch):
    async def review_select(concepts, max_concepts, model, sess):
        return list(concepts)[:max_concepts]

    monkeypatch.setattr(wb, "review_select", review_select)
    run = create_draft(client, targetConcepts="1")  # fake_run makes 2 concepts
    assert start_and_wait(client, run["id"])["status"] == "Completed"

    session = saved_session(client, run["id"])
    active = [c_id for c_id, c in session.concepts.items() if c.active]
    assert len(active) == 1
    assert set(session.results) == set(active)  # only the kept concept was scored


def test_a_failed_run_can_be_started_again(client, fake_run, monkeypatch):
    run = create_draft(client)
    working_synthesize = wb.synthesize

    async def broken_synthesize(**kwargs):
        raise RuntimeError("the model is down")

    monkeypatch.setattr(wb, "synthesize", broken_synthesize)
    job = start_and_wait(client, run["id"])
    assert (job["status"], job["error"]) == ("Failed", "Execution failed. Check model settings and backend configuration before retrying.")

    monkeypatch.setattr(wb, "synthesize", working_synthesize)
    assert start_and_wait(client, run["id"])["status"] == "Completed"
    assert saved_session(client, run["id"]).results


@pytest.mark.parametrize("model", ["default", "gpt-4o-mini"])
def test_saved_settings_are_used_for_drafts_and_background_runs(client, fake_run, model, monkeypatch):
    app = client.app
    from app.credentials import generate_key
    from app.settings import configured_models
    monkeypatch.setenv("MODEL_CREDENTIAL_ENCRYPTION_KEY", generate_key())
    app.state.owns_models = True
    app.state.get_models = partial(get_models, app.state.db_path)
    app.state.get_models_for_user = lambda user, config=None: configured_models(app.state.db_path, user, app.state.auth_settings, config)
    app.state.job_manager.get_models = app.state.get_models_for_user
    app.state.job_manager.close_models = close_models
    response = client.put("/settings/models", json={"provider": "openai", "model": model, "apiKey": "dummy-merge-test"})
    assert response.status_code == 200
    run = create_draft(client)
    assert run["estimatedCost"] > 0
    assert client.patch(f"/runs/{run['id']}", json=config(targetConcepts="8")).status_code == 200
    assert start_and_wait(client, run["id"])["status"] == "Completed"
    assert client.get(f"/runs/{run['id']}").json()["model"] == {"provider": "openai", "model": model}


def test_job_uses_start_time_user_settings_snapshot(client, fake_run, monkeypatch):
    from app.credentials import generate_key
    from app.settings import configured_models
    monkeypatch.setenv("MODEL_CREDENTIAL_ENCRYPTION_KEY", generate_key())
    app = client.app
    app.state.owns_models = True
    app.state.get_models_for_user = lambda user, config=None: configured_models(app.state.db_path, user, app.state.auth_settings, config)
    selected = []
    app.state.job_manager.submit = lambda run_id, work, model_config=None: selected.append(model_config.copy()) or "job-snapshot"
    body = {"provider": "openai", "model": "default", "apiKey": "snapshot-key-one"}
    assert client.put("/settings/models", json=body).status_code == 200
    run = create_draft(client)
    assert client.post(f"/runs/{run['id']}/start").json() == {"jobId": "job-snapshot"}
    assert selected[0]["api_key"] == "snapshot-key-one"
    assert client.put("/settings/models", json={**body, "apiKey": "snapshot-key-two"}).status_code == 200
    assert selected[0]["api_key"] == "snapshot-key-one"


@pytest.mark.parametrize("owned, fails", [(True, False), (True, True), (False, False), (False, True)])
def test_draft_client_cleanup_respects_ownership_and_event_loop(monkeypatch, owned, fails):
    seen = []
    models = {}

    def factory():
        seen.append(("create", asyncio.get_running_loop()))
        return models

    def build(*args):
        if fails:
            raise ValueError("estimate failed")
        return {"draft": True}

    async def close(actual):
        assert actual is models
        seen.append(("close", asyncio.get_running_loop()))

    monkeypatch.setattr("app.runs.build_draft", build)
    monkeypatch.setattr("app.runs.close_models", close)
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(get_models=factory, owns_models=owned)))
    if fails:
        with pytest.raises(ValueError, match="estimate failed"):
            asyncio.run(request_draft(None, None, request))
    else:
        assert asyncio.run(request_draft(None, None, request)) == {"draft": True}
    assert [event for event, _ in seen] == (["create", "close"] if owned else ["create"])
    assert all(loop is seen[0][1] for _, loop in seen)



# F4 Fixes, to check for backend-row-validation

# Basic check, used to make sure the API rejects a run whos ID col is the same as text col.
def test_same_id_and_text_column_returns_422(client):
    response = client.post("/projects/p1/runs", json=config(documentIdColumn="text"))

    assert response.status_code == 422
    assert response.json()["detail"] == {"documentIdColumn":"Choose an ID column that is different from the text column."}



# New F4 and tests and helpers, for further backend testing. 

# creates a dataset, based off client, dataset_id, and csv

def add_dataset(client, dataset_id, csv):
    with transaction(client.app.state.db_path) as connection:
        create_dataset(
            connection,
            dataset_id=dataset_id,
            project_id="p1",
            name=f"{dataset_id}.csv",
            format="CSV",
            file_blob=csv,
            columns=["doc_id", "text"],
            text_columns=["text"],
            row_count=3,
            sample_rows=[],
            id_column=None,
            created_at=TIMESTAMP,
        )



@pytest.mark.parametrize("csv", [
    b"doc_id,text\n1,Late.\n1,Cold.\n2,Fine.\n",
    b"doc_id,text\n1,Late.\n,Cold.\n2,Fine.\n",
])



# non unique Id test 
def test_ids_that_are_not_unique_return_422(client, csv):
    add_dataset(client, "d2", csv)

    response = client.post("/projects/p1/runs", json=config(datasetId="d2"))

    assert response.status_code == 422
    assert response.json()["detail"] == {
        "documentIdColumn":
            "Every row needs its own ID. This column has missing or repeated values."
    }


# checks that deiting an existing draft run, can't be used to sneak in an ID col = text col.
def test_patch_with_same_id_and_text_column_returns_422(client):
    run = create_draft(client)

    response = client.patch(
        f"/runs/{run['id']}",
        json=config(documentIdColumn="text"),
    )

    assert response.status_code == 422
    assert response.json()["detail"] == {
        "documentIdColumn":
            "Choose an ID column that is different from the text column."
    }


# F6 ================================

# Stands in for scoring one concept: every score fails (NaN), as when every LLM call
# fails after its retries
async def all_failed(concept, batch_i, concept_id, df, text_col, doc_id_col, model, batch_size, get_highlights, sess, threshold):
    rows = [[doc_id, text, concept_id, concept.name, concept.prompt, FAILED_SCORE, FAILED_RATIONALE, "", None]
            for doc_id, text in zip(df[doc_id_col], df[text_col])]
    sess.results[concept_id] = pd.DataFrame(rows, columns=SCORE_DF_OUT_COLS)
    return sess.results[concept_id]


# fake_run fails 1 of 3 scores per concept (33%) and still ends Completed (tests above)
def test_a_run_where_most_scores_fail_ends_failed(client, fake_run, monkeypatch):
    monkeypatch.setattr(ci, "score_helper", all_failed)
    job = start_and_wait(client, create_draft(client)["id"])
    assert (job["status"], job["error"]) == ("Failed", MESSAGES["scores_failed"])


def test_a_run_with_no_concepts_ends_failed(client, fake_run, monkeypatch):
    async def no_concepts(cluster_df, doc_id_col, sess, **kwargs):
        empty = pd.Series([], dtype=str)
        return pd.DataFrame({doc_id_col: empty, "concept_name": empty, "concept_prompt": empty}), ""

    monkeypatch.setattr(wb, "synthesize", no_concepts)
    job = start_and_wait(client, create_draft(client)["id"])
    assert (job["status"], job["error"]) == ("Failed", MESSAGES["no_concepts"])


# A failed attempt still paid for every call it made
def test_a_failed_run_reports_what_it_spent(client, fake_run, monkeypatch):
    monkeypatch.setattr(ci, "score_helper", all_failed)
    run = draft_that_costs(client, 0.25)
    assert start_and_wait(client, run["id"])["status"] == "Failed"
    assert client.get(f"/runs/{run['id']}").json()["actualCost"] == 0.25


# Each attempt starts from the draft, so its cost is added to the earlier attempts'
def test_a_retry_adds_to_the_earlier_spend(client, fake_run, monkeypatch):
    working_score_helper = ci.score_helper
    monkeypatch.setattr(ci, "score_helper", all_failed)
    run = draft_that_costs(client, 0.25)
    assert start_and_wait(client, run["id"])["status"] == "Failed"

    monkeypatch.setattr(ci, "score_helper", working_score_helper)
    assert start_and_wait(client, run["id"])["status"] == "Completed"
    assert client.get(f"/runs/{run['id']}").json()["actualCost"] == 0.5


def test_metadata_rename_trims_name_and_preserves_run_data(client):
    run = create_draft(client, name="Original")
    with transaction(client.app.state.db_path) as connection:
        before = dict(get_run(connection, run["id"]))

    response = client.patch(f"/runs/{run['id']}/metadata", json={"name": "  Renamed  "})
    assert response.status_code == 200
    assert response.json()["name"] == "Renamed"
    with transaction(client.app.state.db_path) as connection:
        after = dict(get_run(connection, run["id"]))
    for key in before.keys() - {"name", "updated_at"}:
        assert after[key] == before[key]


@pytest.mark.parametrize("body", [{"name": "   "}, {"name": "New", "status": "Completed"}])
def test_metadata_rename_rejects_invalid_or_protected_fields(client, body):
    run = create_draft(client)
    response = client.patch(f"/runs/{run['id']}/metadata", json=body)
    assert response.status_code == 422


@pytest.mark.parametrize("active", ["Pending", "Running"])
def test_metadata_rename_allows_active_run(client, active):
    run = create_draft(client)
    set_status(client, run["id"], active)
    assert client.patch(f"/runs/{run['id']}/metadata", json={"name": "Live name"}).json()["name"] == "Live name"


def test_stale_draft_editor_cannot_restore_old_run_name(client):
    run = create_draft(client, name="Original")
    assert client.patch(f"/runs/{run['id']}/metadata", json={"name": "Renamed"}).status_code == 200
    response = client.patch(f"/runs/{run['id']}", json=config(name="Original", targetConcepts="8"))
    assert response.status_code == 200
    assert response.json()["name"] == "Renamed"
    assert response.json()["configuration"]["targetConcepts"] == "8"


@pytest.mark.parametrize("run_status", ["Draft", "Completed", "Failed", "Cancelled"])
def test_delete_removes_run_and_jobs_but_preserves_project_and_dataset(client, run_status):
    run = create_draft(client)
    unrelated = create_draft(client, name="Unrelated run")
    if run_status != "Draft":
        set_status(client, run["id"], run_status)
    with transaction(client.app.state.db_path) as connection:
        create_job(connection, job_id="old-job", run_id=run["id"], status="Failed", step=None,
                   done=0, total=0, error=None, created_at=TIMESTAMP, updated_at=TIMESTAMP)
        connection.execute("""INSERT INTO user_model_settings
            (user_id, provider, model, api_key_ciphertext, api_key_nonce, format_version)
            VALUES ('test-user', 'openai', 'model', X'01', X'02', 1)""")

    response = client.delete(f"/runs/{run['id']}")
    assert response.status_code == 204
    assert client.get(f"/runs/{run['id']}").status_code == 404
    with transaction(client.app.state.db_path) as connection:
        assert connection.execute("SELECT 1 FROM projects WHERE id='p1'").fetchone()
        assert connection.execute("SELECT 1 FROM datasets WHERE id='d1'").fetchone()
        assert get_run(connection, unrelated["id"]) is not None
        assert connection.execute("SELECT 1 FROM jobs WHERE run_id=?", (run["id"],)).fetchone() is None
        assert connection.execute("SELECT 1 FROM users WHERE id='test-user'").fetchone()
        assert connection.execute("SELECT 1 FROM user_model_settings WHERE user_id='test-user'").fetchone()


@pytest.mark.parametrize("active", ["Pending", "Running"])
def test_delete_rejects_active_run_or_associated_job(client, active):
    run = create_draft(client)
    set_status(client, run["id"], "Draft")
    with transaction(client.app.state.db_path) as connection:
        create_job(connection, job_id="active-job", run_id=run["id"], status=active, step=None,
                   done=0, total=0, error=None, created_at=TIMESTAMP, updated_at=TIMESTAMP)
    response = client.delete(f"/runs/{run['id']}")
    assert response.status_code == 409
    assert client.get(f"/runs/{run['id']}").status_code == 200


@pytest.mark.parametrize("active", ["Pending", "Running"])
def test_delete_rejects_active_run_status_even_without_active_job(client, active):
    run = create_draft(client)
    set_status(client, run["id"], active)
    assert client.delete(f"/runs/{run['id']}").status_code == 409


def test_delete_unknown_run_returns_404(client):
    assert client.delete("/runs/missing").status_code == 404


def test_foreign_run_rename_and_delete_return_404(client):
    run = create_draft(client)
    with transaction(client.app.state.db_path) as connection:
        connection.execute("""INSERT INTO users (id, identity_provider, provider_sub, created_at, updated_at)
            VALUES ('another-user','google','other-sub',?,?)""", (TIMESTAMP, TIMESTAMP))
        connection.execute("UPDATE projects SET owner_user_id='another-user' WHERE id='p1'")
    assert client.patch(f"/runs/{run['id']}/metadata", json={"name": "Changed"}).status_code == 404
    assert client.delete(f"/runs/{run['id']}").status_code == 404


def test_run_deletion_rolls_back_on_failure(client, monkeypatch):
    run = create_draft(client)
    with transaction(client.app.state.db_path) as connection:
        create_job(connection, job_id="history", run_id=run["id"], status="Failed", step=None,
                   done=0, total=0, error=None, created_at=TIMESTAMP, updated_at=TIMESTAMP)

    def fail(*args):
        raise RuntimeError("injected deletion fault")

    monkeypatch.setattr("app.runs.delete_run_records", fail)
    response = client.delete(f"/runs/{run['id']}")
    assert response.status_code == 500
    with transaction(client.app.state.db_path) as connection:
        assert get_run(connection, run["id"]) is not None
        assert connection.execute("SELECT 1 FROM jobs WHERE id='history'").fetchone()


def test_delete_run_releases_dataset_reference(client):
    run = create_draft(client)
    assert client.delete(f"/runs/{run['id']}").status_code == 204
    assert client.delete("/projects/p1/datasets/d1").status_code == 204


def hold_single_job_worker(client):
    entered = threading.Event()
    release = threading.Event()
    future = client.app.state.job_manager.executor.submit(lambda: (entered.set(), release.wait(10)))
    assert entered.wait(2)
    return release, future


@pytest.mark.parametrize("prior_status", ["Draft", "Failed"])
def test_start_or_retry_winning_the_write_lock_blocks_deletion(client, prior_status):
    run = create_draft(client)
    if prior_status == "Failed":
        set_status(client, run["id"], "Failed")
    release, blocker = hold_single_job_worker(client)
    try:
        started = client.post(f"/runs/{run['id']}/start")
        assert started.status_code == 200
        assert client.delete(f"/runs/{run['id']}").status_code == 409
        cancelled = client.post(f"/runs/{run['id']}/cancel")
        assert cancelled.status_code == 200
        assert cancelled.json()["status"] == "Cancelled"
        assert client.delete(f"/runs/{run['id']}").status_code == 204
    finally:
        release.set()
        blocker.result(timeout=3)
    # The queued worker observes its cancelled job row is gone and exits without
    # resurrecting the run or writing serialized results after deletion.
    client.app.state.job_manager.executor.submit(lambda: None).result(timeout=3)
    with transaction(client.app.state.db_path) as connection:
        assert get_run(connection, run["id"]) is None
        assert connection.execute("SELECT count(*) FROM jobs WHERE run_id=?", (run["id"],)).fetchone()[0] == 0


def test_deletion_winning_before_start_or_draft_update_returns_404(client):
    run = create_draft(client)
    assert client.delete(f"/runs/{run['id']}").status_code == 204
    assert client.post(f"/runs/{run['id']}/start").status_code == 404
    assert client.patch(f"/runs/{run['id']}", json=config()).status_code == 404
    assert client.post(f"/runs/{run['id']}/cancel").status_code == 404
    with transaction(client.app.state.db_path) as connection:
        assert connection.execute("SELECT count(*) FROM jobs WHERE run_id=?", (run["id"],)).fetchone()[0] == 0


def test_delete_during_slow_draft_recalculation_prevents_orphan_update(client, monkeypatch):
    run = create_draft(client)
    entered = threading.Event()
    release = threading.Event()
    original = request_draft

    async def slow_request_draft(*args, **kwargs):
        entered.set()
        assert release.wait(5)
        return await original(*args, **kwargs)

    monkeypatch.setattr("app.runs.request_draft", slow_request_draft)
    with ThreadPoolExecutor(max_workers=1) as pool:
        pending_patch = pool.submit(lambda: client.patch(f"/runs/{run['id']}", json=config(targetConcepts="8")))
        assert entered.wait(3)
        assert client.delete(f"/runs/{run['id']}").status_code == 204
        release.set()
        assert pending_patch.result(timeout=10).status_code == 404
    with transaction(client.app.state.db_path) as connection:
        assert get_run(connection, run["id"]) is None


def test_completed_worker_can_be_deleted_after_terminal_write(client, fake_run):
    run = create_draft(client)
    assert start_and_wait(client, run["id"])["status"] == "Completed"
    # Ensure the worker function itself has returned after committing its terminal state.
    client.app.state.job_manager.executor.submit(lambda: None).result(timeout=3)
    assert client.delete(f"/runs/{run['id']}").status_code == 204
    with transaction(client.app.state.db_path) as connection:
        assert get_run(connection, run["id"]) is None
        assert connection.execute("SELECT count(*) FROM jobs WHERE run_id=?", (run["id"],)).fetchone()[0] == 0


def test_cancelled_queued_job_can_be_deleted_without_worker_resurrection(client, fake_run):
    run = create_draft(client)
    release, blocker = hold_single_job_worker(client)
    try:
        started = client.post(f"/runs/{run['id']}/start")
        assert started.status_code == 200
        cancelled = client.post(f"/runs/{run['id']}/cancel")
        assert cancelled.status_code == 200
        assert cancelled.json()["status"] == "Cancelled"
        assert client.delete(f"/runs/{run['id']}").status_code == 204
    finally:
        release.set()
        blocker.result(timeout=3)
    time.sleep(0.05)
    with transaction(client.app.state.db_path) as connection:
        assert get_run(connection, run["id"]) is None
        assert connection.execute("SELECT count(*) FROM jobs WHERE run_id=?", (run["id"],)).fetchone()[0] == 0


def test_project_and_dataset_deletion_are_serialized_with_run_deletion(client):
    first = create_draft(client)
    assert client.delete(f"/runs/{first['id']}").status_code == 204
    assert client.delete("/projects/p1/datasets/d1").status_code == 204
    # The project remains intact after individual run and dataset cleanup.
    assert client.get("/projects/p1").status_code == 200
    assert client.delete("/projects/p1").status_code == 204
    assert client.delete(f"/runs/{first['id']}").status_code == 404
    assert client.delete("/projects/p1/datasets/d1").status_code == 404


def test_project_deletion_first_makes_run_deletion_return_404(client):
    run = create_draft(client)
    assert client.delete("/projects/p1").status_code == 204
    assert client.delete(f"/runs/{run['id']}").status_code == 404


def test_draft_creation_contract_can_duplicate_configuration_as_fresh_draft(client, monkeypatch):
    builds = []
    original_request_draft = request_draft

    async def tracked_request_draft(*args, **kwargs):
        result = await original_request_draft(*args, **kwargs)
        builds.append(result)
        return result

    monkeypatch.setattr("app.runs.request_draft", tracked_request_draft)
    source = create_draft(client, name="Original", targetConcepts="12", seedPhrase="delivery")
    set_status(client, source["id"], "Completed")
    with transaction(client.app.state.db_path) as connection:
        connection.execute("UPDATE runs SET cost_so_far=0.25 WHERE id=?", (source["id"],))
        create_job(connection, job_id="completed-attempt", run_id=source["id"], status="Completed", step="Score",
                   done=3, total=3, error=None, created_at=TIMESTAMP, updated_at=TIMESTAMP)
    source = client.get(f"/runs/{source['id']}").json()
    duplicate = client.post("/projects/p1/runs", json={**source["configuration"], "name": "Original (Copy)"})
    assert duplicate.status_code == 201
    copy = duplicate.json()
    assert copy["id"] != source["id"]
    assert copy["status"] == "Draft"
    assert copy["configuration"] == source["configuration"]
    assert copy["actualCost"] is None and copy["latestJob"] is None
    assert len(builds) == 2
    with transaction(client.app.state.db_path) as connection:
        assert connection.execute("SELECT count(*) FROM jobs WHERE run_id=?", (copy["id"],)).fetchone()[0] == 0
        assert get_run(connection, copy["id"])["cost_so_far"] == 0
