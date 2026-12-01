import pytest
from fastapi.testclient import TestClient

from app.db import (
    create_dataset,
    create_project,
    create_run,
    delete_dataset,
    delete_project_records,
    transaction,
)
from authenticated_app import create_resource_test_app as create_app


STAMP = "2026-11-30T12:00:00+00:00"
CSV = b"id,text\n1,First row\n2,Second row\n"
JSON = b'[{"id": 3, "text": "Third row"}]'


@pytest.fixture
def dataset_client(monkeypatch, tmp_path):
    path = str(tmp_path / "dataset-management.db")
    monkeypatch.setenv("LLOOM_DB_PATH", path)
    with TestClient(create_app(), raise_server_exceptions=False) as client:
        yield client, path


def seed_project(path, *, project_id="p1", owner="test-user", with_dataset=True):
    with transaction(path) as db:
        if owner != "test-user":
            db.execute(
                """INSERT OR IGNORE INTO users
                (id, identity_provider, provider_sub, email, email_verified, name, picture_url, created_at, updated_at)
                VALUES (?, 'development', ?, NULL, 0, ?, NULL, ?, ?)""",
                (owner, f"subject-{owner}", owner, STAMP, STAMP),
            )
        create_project(
            db,
            project_id=project_id,
            name=f"Project {project_id}",
            description="Keep this description",
            created_at=STAMP,
            last_opened_at=STAMP,
            owner_user_id=owner,
        )
        if with_dataset:
            create_dataset(
                db,
                dataset_id=f"{project_id}-dataset",
                project_id=project_id,
                name="existing.csv",
                format="CSV",
                file_blob=CSV,
                columns=["id", "text"],
                text_columns=["text"],
                row_count=2,
                sample_rows=[{"id": "1", "text": "First row"}],
                id_column=None,
                created_at=STAMP,
            )


def upload(client, project_id, files):
    return client.post(
        f"/projects/{project_id}/datasets",
        files=[("files", (name, content, content_type)) for name, content, content_type in files],
    )


def test_uploads_multiple_csv_and_json_files_preserving_project_and_original_bytes(dataset_client):
    client, path = dataset_client
    seed_project(path)
    with transaction(path) as db:
        create_run(
            db,
            run_id="kept-run",
            project_id="p1",
            dataset_id="p1-dataset",
            name="Kept run",
            config={"datasetId": "p1-dataset"},
            status="Completed",
            params={},
            generation_estimate=None,
            score_estimate=None,
            session_pickle=b"saved result",
            created_at=STAMP,
            updated_at=STAMP,
        )

    response = upload(
        client,
        "p1",
        [
            ("duplicate.csv", CSV, "text/csv"),
            ("duplicate.csv", b"id,text\n4,Another file\n", "text/csv"),
            ("records.json", JSON, "application/json"),
        ],
    )

    assert response.status_code == 201
    added = response.json()["datasets"]
    assert len(added) == 3
    assert len({item["id"] for item in added}) == 3
    assert [item["name"] for item in added[:2]] == ["duplicate.csv", "duplicate.csv"]
    assert [item["format"] for item in added] == ["CSV", "CSV", "JSON"]
    assert added[2]["sampleRows"] == [{"id": "3", "text": "Third row"}]
    with transaction(path) as db:
        project = db.execute("SELECT name, description, created_at FROM projects WHERE id='p1'").fetchone()
        assert tuple(project) == ("Project p1", "Keep this description", STAMP)
        assert db.execute("SELECT count(*) FROM datasets WHERE project_id='p1'").fetchone()[0] == 4
        run = db.execute("SELECT session_pickle, dataset_id FROM runs WHERE id='kept-run'").fetchone()
        assert tuple(run) == (b"saved result", "p1-dataset")
        stored = db.execute(
            "SELECT file_blob FROM datasets WHERE id=?", (added[0]["id"],)
        ).fetchone()[0]
        assert stored == CSV


def test_invalid_file_rejects_the_entire_upload_batch(dataset_client):
    client, path = dataset_client
    seed_project(path)

    response = upload(
        client,
        "p1",
        [
            ("valid.csv", CSV, "text/csv"),
            ("broken.json", b'[{"text": }]', "application/json"),
        ],
    )

    assert response.status_code == 422
    assert "broken.json" in response.json()["detail"]
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM datasets WHERE project_id='p1'").fetchone()[0] == 1


@pytest.mark.parametrize(
    ("filename", "contents", "content_type", "status"),
    [
        ("no-text.csv", b"id,score\n1,5\n", "text/csv", 422),
        ("broken.csv", b'"unclosed,text\n1,x', "text/csv", 422),
        ("archive.zip", b"PK", "application/zip", 415),
    ],
)
def test_backend_validation_errors_name_the_rejected_file(
    dataset_client, filename, contents, content_type, status
):
    client, path = dataset_client
    seed_project(path)
    response = upload(client, "p1", [(filename, contents, content_type)])
    assert response.status_code == status
    assert filename in response.json()["detail"]
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM datasets WHERE project_id='p1'").fetchone()[0] == 1


def test_foreign_project_upload_and_cross_project_dataset_delete_return_404(dataset_client):
    client, path = dataset_client
    seed_project(path)
    seed_project(path, project_id="foreign", owner="another-user")

    upload_response = upload(client, "foreign", [("new.csv", CSV, "text/csv")])
    delete_response = client.delete("/projects/foreign/datasets/p1-dataset")

    assert upload_response.status_code == 404
    assert delete_response.status_code == 404
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM datasets WHERE project_id='foreign'").fetchone()[0] == 1


def test_unreferenced_final_dataset_can_be_deleted_without_deleting_project(dataset_client):
    client, path = dataset_client
    seed_project(path)

    response = client.delete("/projects/p1/datasets/p1-dataset")

    assert response.status_code == 204
    project = client.get("/projects/p1")
    assert project.status_code == 200
    assert project.json()["datasets"] == []
    assert project.json()["name"] == "Project p1"


@pytest.mark.parametrize("run_status", ["Draft", "Pending", "Running", "Completed", "Failed", "Cancelled"])
def test_dataset_referenced_by_any_run_status_cannot_be_deleted(dataset_client, run_status):
    client, path = dataset_client
    seed_project(path)
    with transaction(path) as db:
        create_run(
            db,
            run_id=f"run-{run_status}",
            project_id="p1",
            dataset_id="p1-dataset",
            name="Referenced run",
            config={},
            status=run_status,
            params={},
            generation_estimate=None,
            score_estimate=None,
            session_pickle=None,
            created_at=STAMP,
            updated_at=STAMP,
        )

    response = client.delete("/projects/p1/datasets/p1-dataset")

    assert response.status_code == 409
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM datasets WHERE id='p1-dataset'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM runs WHERE id=?", (f"run-{run_status}",)).fetchone()[0] == 1


def test_failed_dataset_delete_rolls_back_completely(dataset_client):
    client, path = dataset_client
    seed_project(path)
    with transaction(path) as db:
        db.execute("""CREATE TRIGGER reject_dataset_delete BEFORE DELETE ON datasets
            BEGIN SELECT RAISE(ABORT, 'injected dataset deletion failure'); END""")

    response = client.delete("/projects/p1/datasets/p1-dataset")

    assert response.status_code == 500
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE id='p1'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM datasets WHERE id='p1-dataset'").fetchone()[0] == 1


def test_failed_batch_insert_rolls_back_every_new_dataset(dataset_client):
    client, path = dataset_client
    seed_project(path)
    with transaction(path) as db:
        db.execute("""CREATE TRIGGER reject_second_dataset BEFORE INSERT ON datasets
            WHEN NEW.name='second.csv'
            BEGIN SELECT RAISE(ABORT, 'injected dataset insertion failure'); END""")

    response = upload(
        client,
        "p1",
        [
            ("first.csv", CSV, "text/csv"),
            ("second.csv", CSV, "text/csv"),
        ],
    )

    assert response.status_code == 500
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE id='p1'").fetchone()[0] == 1
        names = db.execute("SELECT name FROM datasets WHERE project_id='p1'").fetchall()
        assert [row["name"] for row in names] == ["existing.csv"]


def test_upload_rechecks_project_after_parsing_when_project_was_deleted(dataset_client, monkeypatch):
    client, path = dataset_client
    seed_project(path)
    import app.projects as project_routes

    original = project_routes.prepare_dataset_batch

    async def delete_after_precheck(files, limits):
        with transaction(path, immediate=True) as db:
            delete_project_records(db, "p1")
        return await original(files, limits)

    monkeypatch.setattr(project_routes, "prepare_dataset_batch", delete_after_precheck)
    response = upload(client, "p1", [("late.csv", CSV, "text/csv")])

    assert response.status_code == 404
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE id='p1'").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM datasets WHERE name='late.csv'").fetchone()[0] == 0


def test_upload_that_wins_project_deletion_race_is_removed_with_project(dataset_client):
    client, path = dataset_client
    seed_project(path)
    response = upload(client, "p1", [("before-delete.csv", CSV, "text/csv")])
    assert response.status_code == 201
    assert client.delete("/projects/p1").status_code == 204
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE id='p1'").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM datasets WHERE project_id='p1'").fetchone()[0] == 0


def test_delete_wins_race_with_draft_creation_without_orphan_run(dataset_client, monkeypatch):
    client, path = dataset_client
    seed_project(path)
    import app.runs as run_routes

    async def delete_dataset_during_estimate(*args, **kwargs):
        with transaction(path, immediate=True) as db:
            delete_dataset(db, project_id="p1", dataset_id="p1-dataset")
        return {"config": {}, "params": {}, "generation_estimate": None,
                "score_estimate": None, "session_pickle": None}

    monkeypatch.setattr(run_routes, "request_draft", delete_dataset_during_estimate)
    response = client.post(
        "/projects/p1/runs",
        json={"datasetId": "p1-dataset", "textColumn": "text", "documentIdColumn": "id",
              "targetConcepts": "2", "seedPhrase": "", "synthesisRounds": 1,
              "automaticReview": True},
    )
    assert response.status_code == 404
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM runs WHERE project_id='p1'").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM datasets WHERE project_id='p1'").fetchone()[0] == 0


def test_run_creation_wins_race_and_protects_referenced_dataset(dataset_client, monkeypatch):
    client, path = dataset_client
    seed_project(path)
    import app.runs as run_routes

    async def estimate(*args, **kwargs):
        return {"config": {}, "params": {}, "generation_estimate": None,
                "score_estimate": None, "session_pickle": None}

    monkeypatch.setattr(run_routes, "request_draft", estimate)
    response = client.post(
        "/projects/p1/runs",
        json={"datasetId": "p1-dataset", "textColumn": "text", "documentIdColumn": "id",
              "targetConcepts": "2", "seedPhrase": "", "synthesisRounds": 1,
              "automaticReview": True},
    )
    assert response.status_code == 201
    assert client.delete("/projects/p1/datasets/p1-dataset").status_code == 409


def seed_second_dataset(path):
    with transaction(path) as db:
        create_dataset(
            db,
            dataset_id="p1-dataset-2",
            project_id="p1",
            name="second.csv",
            format="CSV",
            file_blob=CSV,
            columns=["id", "text"],
            text_columns=["text"],
            row_count=2,
            sample_rows=[],
            id_column=None,
            created_at=STAMP,
        )


def draft_request(dataset_id):
    return {
        "datasetId": dataset_id,
        "textColumn": "text",
        "documentIdColumn": "id",
        "targetConcepts": "2",
        "seedPhrase": "",
        "synthesisRounds": 1,
        "automaticReview": True,
    }


async def fake_draft(*args, **kwargs):
    return {"config": {}, "params": {}, "generation_estimate": None,
            "score_estimate": None, "session_pickle": None}


def test_delete_wins_race_with_draft_update_without_changing_existing_run(dataset_client, monkeypatch):
    client, path = dataset_client
    seed_project(path)
    seed_second_dataset(path)
    with transaction(path) as db:
        create_run(
            db,
            run_id="draft-run",
            project_id="p1",
            dataset_id="p1-dataset",
            name="Existing draft",
            config={},
            status="Draft",
            params={},
            generation_estimate=None,
            score_estimate=None,
            session_pickle=None,
            created_at=STAMP,
            updated_at=STAMP,
        )
    import app.runs as run_routes

    async def delete_during_estimate(*args, **kwargs):
        with transaction(path, immediate=True) as db:
            delete_dataset(db, project_id="p1", dataset_id="p1-dataset-2")
        return await fake_draft()

    monkeypatch.setattr(run_routes, "request_draft", delete_during_estimate)
    response = client.patch("/runs/draft-run", json=draft_request("p1-dataset-2"))
    assert response.status_code == 404
    with transaction(path) as db:
        run = db.execute("SELECT dataset_id, status FROM runs WHERE id='draft-run'").fetchone()
        assert tuple(run) == ("p1-dataset", "Draft")


def test_draft_update_wins_race_and_protects_new_dataset_association(dataset_client, monkeypatch):
    client, path = dataset_client
    seed_project(path)
    seed_second_dataset(path)
    with transaction(path) as db:
        create_run(
            db,
            run_id="draft-run",
            project_id="p1",
            dataset_id="p1-dataset",
            name="Existing draft",
            config={},
            status="Draft",
            params={},
            generation_estimate=None,
            score_estimate=None,
            session_pickle=None,
            created_at=STAMP,
            updated_at=STAMP,
        )
    import app.runs as run_routes

    monkeypatch.setattr(run_routes, "request_draft", fake_draft)
    response = client.patch("/runs/draft-run", json=draft_request("p1-dataset-2"))
    assert response.status_code == 200
    assert client.delete("/projects/p1/datasets/p1-dataset-2").status_code == 409


def test_foreign_dataset_delete_returns_404(dataset_client):
    client, path = dataset_client
    seed_project(path)
    seed_project(path, project_id="foreign", owner="another-user")
    response = client.delete("/projects/foreign/datasets/foreign-dataset")
    assert response.status_code == 404
