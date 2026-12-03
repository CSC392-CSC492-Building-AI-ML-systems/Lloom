from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from threading import Event
import json

import pytest

from app.auth import require_authenticated
from app.db import (
    create_dataset,
    delete_project_records,
    create_job,
    create_project,
    create_run,
    transaction,
)
from authenticated_app import create_resource_test_app

STAMP = "2026-11-30T12:00:00+00:00"


@pytest.fixture
def client(monkeypatch, tmp_path):
    path = str(tmp_path / "project-settings.db")
    monkeypatch.setenv("LLOOM_DB_PATH", path)
    from fastapi.testclient import TestClient

    with TestClient(create_resource_test_app()) as test_client:
        yield test_client, path


def seed_project(path, project_id="p1", *, user_id="test-user", with_data=True):
    with transaction(path) as db:
        if user_id != "test-user":
            db.execute(
                """INSERT OR IGNORE INTO users
                (id,identity_provider,provider_sub,email,email_verified,name,created_at,updated_at)
                VALUES (?,'google',?,?,1,?,?,?)""",
                (user_id, user_id, f"{user_id}@example.test", user_id, STAMP, STAMP),
            )
        create_project(
            db,
            project_id=project_id,
            name="Original project",
            description="Original description",
            created_at=STAMP,
            last_opened_at=STAMP,
            owner_user_id=user_id,
        )
        if with_data:
            create_dataset(
                db,
                dataset_id=f"{project_id}-dataset",
                project_id=project_id,
                name="reviews.csv",
                format="CSV",
                file_blob=b"doc_id,text\n1,Hello\n",
                columns=["doc_id", "text"],
                text_columns=["text"],
                row_count=1,
                sample_rows=[],
                id_column="doc_id",
                created_at=STAMP,
            )
            create_run(
                db,
                run_id=f"{project_id}-run",
                project_id=project_id,
                dataset_id=f"{project_id}-dataset",
                name="Analysis",
                config={"targetConcepts": "2"},
                status="Completed",
                params={},
                generation_estimate=None,
                score_estimate=None,
                session_pickle=b"saved-results",
                created_at=STAMP,
                updated_at=STAMP,
            )
            create_job(
                db,
                job_id=f"{project_id}-job",
                run_id=f"{project_id}-run",
                status="Completed",
                step="Score",
                done=1,
                total=1,
                error=None,
                created_at=STAMP,
                updated_at=STAMP,
            )


def prepare_startable_run(path):
    config = {
        "datasetId": "p1-dataset",
        "textColumn": "text",
        "documentIdColumn": "doc_id",
        "targetConcepts": "2",
        "seedPhrase": "",
        "synthesisRounds": 1,
        "automaticReview": True,
    }
    with transaction(path) as db:
        db.execute(
            "UPDATE runs SET status='Draft', config_json=? WHERE id='p1-run'",
            (json.dumps(config),),
        )
def test_update_project_metadata_normalizes_without_changing_analysis_data(client):
    api, path = client
    seed_project(path)
    response = api.patch(
        "/projects/p1",
        json={"name": "  Updated project  ", "description": "  New context  "},
    )
    assert response.status_code == 200
    assert response.json() == {
        "id": "p1",
        "name": "Updated project",
        "description": "New context",
        "created": STAMP,
        "lastOpened": STAMP,
    }
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM datasets WHERE project_id='p1'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM runs WHERE project_id='p1'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM jobs WHERE run_id='p1-run'").fetchone()[0] == 1
        assert db.execute("SELECT session_pickle FROM runs WHERE id='p1-run'").fetchone()[0] == b"saved-results"


@pytest.mark.parametrize("name", ["", "   "])
def test_update_project_rejects_empty_name(client, name):
    api, path = client
    seed_project(path, with_data=False)
    response = api.patch("/projects/p1", json={"name": name, "description": "changed"})
    assert response.status_code == 422
    assert response.json()["detail"] == "Project name is required."
    with transaction(path) as db:
        assert db.execute("SELECT name FROM projects WHERE id='p1'").fetchone()[0] == "Original project"


def test_project_update_and_delete_hide_foreign_ids(client):
    api, path = client
    seed_project(path, user_id="other-user", with_data=False)
    api.app.dependency_overrides[require_authenticated] = lambda: {"id": "test-user"}
    payload = {"name": "stolen", "description": "stolen"}
    assert api.patch("/projects/p1", json=payload).status_code == 404
    assert api.delete("/projects/p1").status_code == 404
    with transaction(path) as db:
        assert db.execute("SELECT name FROM projects WHERE id='p1'").fetchone()[0] == "Original project"


def test_delete_project_removes_children_and_preserves_other_account_data(client):
    api, path = client
    seed_project(path)
    seed_project(path, "p2", user_id="another-user", with_data=True)
    with transaction(path) as db:
        # These rows belong to the user, not to the project being deleted.
        db.execute("INSERT INTO sessions (token_hash,user_id,csrf_token_hash,created_at,expires_at) VALUES ('s','test-user','c',?,?)", (STAMP, STAMP))
        db.execute("INSERT INTO user_model_settings VALUES ('test-user','openai','gpt-test',X'01',X'02',1)")

    response = api.delete("/projects/p1")
    assert response.status_code == 204
    with transaction(path) as db:
        for table, key in (("projects", "p1"), ("datasets", "p1-dataset"), ("runs", "p1-run"), ("jobs", "p1-job")):
            assert db.execute(f"SELECT count(*) FROM {table} WHERE id=?", (key,)).fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM projects WHERE id='p2'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM datasets WHERE project_id='p2'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM sessions WHERE user_id='test-user'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM user_model_settings WHERE user_id='test-user'").fetchone()[0] == 1


def test_delete_empty_project(client):
    api, path = client
    seed_project(path, with_data=False)
    assert api.delete("/projects/p1").status_code == 204
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE id='p1'").fetchone()[0] == 0


@pytest.mark.parametrize(
    ("run_status", "job_status"),
    [("Draft", "Pending"), ("Draft", "Running"), ("Pending", "Failed"), ("Running", "Completed")],
)
def test_delete_project_is_blocked_for_active_run_or_job(client, run_status, job_status):
    api, path = client
    seed_project(path, with_data=False)
    with transaction(path) as db:
        create_dataset(
            db, dataset_id="d1", project_id="p1", name="x.csv", format="CSV",
            file_blob=b"doc_id,text\n1,hello\n", columns=["doc_id", "text"],
            text_columns=["text"], row_count=1, sample_rows=[], id_column="doc_id", created_at=STAMP,
        )
        create_run(
            db, run_id="r1", project_id="p1", dataset_id="d1", name="Run", config={},
            status=run_status, params={}, generation_estimate=None, score_estimate=None,
            session_pickle=None, created_at=STAMP, updated_at=STAMP,
        )
        create_job(
            db, job_id="j1", run_id="r1", status=job_status, step=None, done=0, total=0,
            error=None, created_at=STAMP, updated_at=STAMP,
        )
    response = api.delete("/projects/p1")
    assert response.status_code == 409
    assert "active run" in response.json()["detail"].lower()
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE id='p1'").fetchone()[0] == 1


def test_delete_project_rolls_back_all_rows_when_final_delete_fails(client):
    api, path = client
    seed_project(path)
    with transaction(path) as db:
        db.execute("CREATE TRIGGER prevent_project_delete BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT, 'injected'); END")
    response = api.delete("/projects/p1")
    assert response.status_code == 500
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE id='p1'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM datasets WHERE project_id='p1'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM runs WHERE project_id='p1'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM jobs WHERE run_id='p1-run'").fetchone()[0] == 1


def test_delete_wins_lock_then_concurrent_run_start_returns_404(client, monkeypatch):
    api, path = client
    seed_project(path)
    prepare_startable_run(path)
    api.app.state.owns_models = False
    project_routes = __import__("app.projects", fromlist=["delete_project_records"])
    original_delete = project_routes.delete_project_records
    lock_acquired = Event()
    release_delete = Event()

    def pause_after_active_check(connection, project_id):
        lock_acquired.set()
        assert release_delete.wait(5)
        original_delete(connection, project_id)

    monkeypatch.setattr(project_routes, "delete_project_records", pause_after_active_check)
    original_submit = api.app.state.job_manager.submit
    submit_reached = Event()

    def observe_submit(*args, **kwargs):
        submit_reached.set()
        return original_submit(*args, **kwargs)

    monkeypatch.setattr(api.app.state.job_manager, "submit", observe_submit)
    with ThreadPoolExecutor(max_workers=2) as pool:
        deleting = pool.submit(api.delete, "/projects/p1")
        assert lock_acquired.wait(5)
        starting = pool.submit(api.post, "/runs/p1-run/start")
        assert submit_reached.wait(5)
        release_delete.set()
        assert deleting.result(timeout=5).status_code == 204
        assert starting.result(timeout=5).status_code == 404
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM jobs WHERE run_id='p1-run'").fetchone()[0] == 0


def test_run_start_wins_lock_and_project_delete_returns_conflict(client, monkeypatch):
    api, path = client
    seed_project(path)
    api.app.state.owns_models = False
    prepare_startable_run(path)
    # Keep the actual submit path and its Pending row, while capturing rather than
    # starting a worker that would require an LLooM serialized session.
    api.app.state.job_manager.executor.submit = lambda *args, **kwargs: None
    started = api.post("/runs/p1-run/start")
    assert started.status_code == 200
    assert api.delete("/projects/p1").status_code == 409


def test_draft_creation_rechecks_project_after_estimation_before_insert(client, monkeypatch):
    api, path = client
    seed_project(path, with_data=False)
    with transaction(path) as db:
        create_dataset(
            db,
            dataset_id="p1-dataset",
            project_id="p1",
            name="reviews.csv",
            format="CSV",
            file_blob=b"doc_id,text\n1,Hello\n",
            columns=["doc_id", "text"],
            text_columns=["text"],
            row_count=1,
            sample_rows=[],
            id_column="doc_id",
            created_at=STAMP,
        )
    # This request reaches the post-estimation ownership check with the project gone.
    import app.runs as run_routes

    async def remove_then_return(*args, **kwargs):
        with transaction(path, immediate=True) as db:
            delete_project_records(db, "p1")
        return {
            "config": {}, "params": {}, "generation_estimate": None,
            "score_estimate": None, "session_pickle": None,
        }

    monkeypatch.setattr(run_routes, "request_draft", remove_then_return)
    response = api.post(
        "/projects/p1/runs",
        json={"datasetId": "p1-dataset", "textColumn": "text", "documentIdColumn": "doc_id",
              "targetConcepts": "2", "seedPhrase": "", "synthesisRounds": 1, "automaticReview": True},
    )
    assert response.status_code == 404
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE id='p1'").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM runs WHERE project_id='p1'").fetchone()[0] == 0


def test_draft_update_rechecks_run_after_estimation_before_mutating(client, monkeypatch):
    api, path = client
    seed_project(path)
    with transaction(path) as db:
        db.execute("UPDATE runs SET status='Draft', config_json='{}' WHERE id='p1-run'")

    import app.runs as run_routes

    async def delete_then_return(*args, **kwargs):
        with transaction(path, immediate=True) as db:
            delete_project_records(db, "p1")
        return {
            "config": {"targetConcepts": "9"}, "params": {}, "generation_estimate": None,
            "score_estimate": None, "session_pickle": None,
        }

    monkeypatch.setattr(run_routes, "request_draft", delete_then_return)
    response = api.patch(
        "/runs/p1-run",
        json={"datasetId": "p1-dataset", "textColumn": "text", "documentIdColumn": "doc_id",
              "targetConcepts": "9", "seedPhrase": "", "synthesisRounds": 1, "automaticReview": True},
    )
    assert response.status_code == 404
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE id='p1'").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM runs WHERE id='p1-run'").fetchone()[0] == 0
