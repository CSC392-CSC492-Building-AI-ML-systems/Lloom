import base64
import os
import sqlite3
import time

import pytest
from fastapi import Request
from fastapi.testclient import TestClient

from app.credentials import CredentialKeyError, check_sentinel, decrypt, encrypt, generate_key, encryption_key
from app.db import create_dataset, create_job, create_project, create_run, get_user_model_settings, initialize_database, save_user_model_settings, transaction
from app.main import create_app
from app.auth import require_authenticated

STAMP = "2026-11-30T12:00:00+00:00"


@pytest.fixture
def api(monkeypatch, tmp_path):
    monkeypatch.setenv("LLOOM_DB_PATH", str(tmp_path / "isolated.db"))
    monkeypatch.setenv("MODEL_CREDENTIAL_ENCRYPTION_KEY", generate_key())
    app = create_app(get_models=lambda: {})
    def selected_user(request: Request):
        user_id = request.headers.get("x-test-user", "user-a")
        return {"id": user_id, "identity_provider": "google", "provider_sub": user_id,
                "email": f"{user_id}@example.test", "email_verified": 1, "name": user_id, "picture_url": None}
    app.dependency_overrides[require_authenticated] = selected_user
    @app.on_event("startup")
    def seed_users():
        with transaction(app.state.db_path) as db:
            for user_id in ("user-a", "user-b"):
                db.execute("""INSERT INTO users (id,identity_provider,provider_sub,email,email_verified,name,created_at,updated_at)
                    VALUES (?,?,?, ?,1,?,?,?)""", (user_id, "google", user_id, f"{user_id}@example.test", user_id, STAMP, STAMP))
    with TestClient(app) as client:
        yield client


def add_owned_resources(api):
    with transaction(api.app.state.db_path) as db:
        for user_id, project_id, dataset_id, run_id, job_id in (
            ("user-a", "pa", "da", "ra", "ja"), ("user-b", "pb", "db", "rb", "jb")
        ):
            create_project(db, project_id=project_id, name=project_id, description="", created_at=STAMP,
                           last_opened_at=STAMP, owner_user_id=user_id)
            create_dataset(db, dataset_id=dataset_id, project_id=project_id, name="x.csv", format="CSV",
                           file_blob=b"doc_id,text\n1,Hello\n", columns=["doc_id", "text"], text_columns=["text"],
                           row_count=1, sample_rows=[], id_column="doc_id", created_at=STAMP)
            create_run(db, run_id=run_id, project_id=project_id, dataset_id=dataset_id, name=run_id,
                       config={}, status="Draft", params={}, generation_estimate=None, score_estimate=None,
                       session_pickle=b"not-a-pickle", created_at=STAMP, updated_at=STAMP)
            create_job(db, job_id=job_id, run_id=run_id, status="Pending", step=None, done=0, total=0,
                       error=None, created_at=STAMP, updated_at=STAMP)


def test_project_lists_and_resource_reads_are_isolated_before_session_load(api, monkeypatch):
    add_owned_resources(api)
    import app.results as result_routes
    monkeypatch.setattr(result_routes, "load_session", lambda *args: pytest.fail("foreign session was loaded"))
    assert [p["id"] for p in api.get("/projects", headers={"x-test-user": "user-a"}).json()] == ["pa"]
    assert [p["id"] for p in api.get("/projects", headers={"x-test-user": "user-b"}).json()] == ["pb"]
    for path in ("/projects/pb", "/runs/rb", "/runs/rb/results", "/runs/rb/export", "/jobs/jb"):
        assert api.get(path, headers={"x-test-user": "user-a"}).status_code == 404, path
    config = {"datasetId": "db", "textColumn": "text", "documentIdColumn": "doc_id", "targetConcepts": "2",
              "seedPhrase": "", "synthesisRounds": 1, "automaticReview": True}
    assert api.patch("/runs/rb", json=config, headers={"x-test-user": "user-a"}).status_code == 404
    association = api.post("/projects/pa/runs", json=config, headers={"x-test-user": "user-a"})
    assert association.status_code == 422
    assert "datasetId" in association.json()["detail"]


def test_foreign_run_cannot_be_started_or_cancelled_and_provider_is_not_called(api):
    add_owned_resources(api)
    called = []
    api.app.state.get_models_for_user = lambda *args: called.append(args) or {}
    headers = {"x-test-user": "user-a"}
    assert api.post("/runs/rb/start", headers=headers).status_code == 404
    assert api.post("/runs/rb/cancel", headers=headers).status_code == 404
    assert not called
    with transaction(api.app.state.db_path) as db:
        assert db.execute("SELECT status FROM runs WHERE id='rb'").fetchone()[0] == "Draft"
        assert db.execute("SELECT cancel_requested FROM jobs WHERE id='jb'").fetchone()[0] == 0


def test_cross_project_dataset_run_association_is_rejected_by_sqlite(api):
    add_owned_resources(api)
    with pytest.raises(sqlite3.IntegrityError, match="same project"):
        with transaction(api.app.state.db_path) as db:
            create_run(db, run_id="bad", project_id="pa", dataset_id="db", name="bad", config={}, status="Draft",
                       params={}, generation_estimate=None, score_estimate=None, session_pickle=None,
                       created_at=STAMP, updated_at=STAMP)


def test_per_user_model_settings_are_encrypted_and_blank_preservation_is_scoped(api):
    headers_a, headers_b = {"x-test-user": "user-a"}, {"x-test-user": "user-b"}
    body = {"provider": "openai", "model": "default", "apiKey": "only-user-a-secret"}
    assert api.put("/settings/models", json=body, headers=headers_a).json()["hasKey"] is True
    assert api.get("/settings/models", headers=headers_b).json()["hasKey"] is False
    assert api.put("/settings/models", json={**body, "apiKey": ""}, headers=headers_b).status_code == 400
    with transaction(api.app.state.db_path) as db:
        row = db.execute("SELECT api_key_ciphertext FROM user_model_settings WHERE user_id='user-a'").fetchone()
        assert b"only-user-a-secret" not in row[0]
        assert db.execute("SELECT user_id FROM user_model_settings").fetchall()[0][0] == "user-a"
    second = {"provider": "openai", "model": "gpt-4o-mini", "apiKey": "only-user-b-secret"}
    assert api.put("/settings/models", json=second, headers=headers_b).status_code == 200
    assert api.put("/settings/models", json={**second, "apiKey": ""}, headers=headers_b).status_code == 200
    assert api.get("/settings/models", headers=headers_a).json() == {"provider": "openai", "model": "default", "hasKey": True, "credentialSource": "saved"}
    with transaction(api.app.state.db_path) as db:
        a = db.execute("SELECT api_key_ciphertext FROM user_model_settings WHERE user_id='user-a'").fetchone()[0]
        b = db.execute("SELECT api_key_ciphertext FROM user_model_settings WHERE user_id='user-b'").fetchone()[0]
        assert a != b


def test_google_user_never_falls_back_to_developer_environment(api, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "operator-secret")
    monkeypatch.setenv("LLM_API_KEY", "ollama-secret")
    assert api.get("/settings/models", headers={"x-test-user": "user-b"}).json()["hasKey"] is False


def test_ciphertext_cannot_be_transferred_between_users():
    key = base64.urlsafe_b64decode(generate_key() + "==")
    ciphertext, nonce, version = encrypt("secret", key, "user-a", "provider-api-key")
    with pytest.raises(Exception):
        decrypt(ciphertext, nonce, version, key, "user-b", "provider-api-key")


def test_unowned_legacy_project_is_hidden_until_explicit_cli_adoption(api):
    with transaction(api.app.state.db_path) as db:
        create_project(db, project_id="legacy-p", name="legacy", description="", created_at=STAMP, last_opened_at=STAMP)
    assert api.get("/projects/legacy-p", headers={"x-test-user": "user-a"}).status_code == 404
    from app.legacy_adoption import main
    phrase = "BACKUP VERIFIED; ADOPT PROJECTS user-a legacy-p"
    assert main(["--database", api.app.state.db_path, "adopt-projects", "--user-id", "user-a",
                 "--project-ids", "legacy-p", "--confirm", phrase]) == 0
    assert api.get("/projects/legacy-p", headers={"x-test-user": "user-a"}).status_code == 200
    assert api.get("/projects/legacy-p", headers={"x-test-user": "user-b"}).status_code == 404


def test_adoption_refuses_reassignment_and_unknown_user(api):
    add_owned_resources(api)
    from app.legacy_adoption import main
    with pytest.raises(SystemExit, match="unowned"):
        main(["--database", api.app.state.db_path, "adopt-projects", "--user-id", "user-b",
              "--project-ids", "pa", "--confirm", "BACKUP VERIFIED; ADOPT PROJECTS user-b pa"])
    with pytest.raises(SystemExit, match="does not exist"):
        main(["--database", api.app.state.db_path, "adopt-projects", "--user-id", "missing",
              "--project-ids", "pa", "--confirm", "BACKUP VERIFIED; ADOPT PROJECTS missing pa"])


def test_legacy_credentials_require_separate_explicit_adoption(api):
    key = encryption_key()
    cipher, nonce, version = encrypt("quarantined-secret", key, "legacy", "provider-api-key")
    check_cipher, check_nonce, check_version = check_sentinel(key)
    with transaction(api.app.state.db_path) as db:
        db.execute("INSERT INTO credential_key_check VALUES (1,?,?,?)", (check_cipher, check_nonce, check_version))
        db.execute("INSERT INTO legacy_model_credentials VALUES (1,'openai','default',?,?,?)", (cipher, nonce, version))
    from app.legacy_adoption import main
    assert main(["--database", api.app.state.db_path, "adopt-credentials", "--user-id", "user-a",
                 "--confirm", "BACKUP VERIFIED; ADOPT LEGACY CREDENTIALS user-a"]) == 0
    with transaction(api.app.state.db_path) as db:
        assert db.execute("SELECT 1 FROM legacy_model_credentials").fetchone() is None
        assert get_user_model_settings(db, "user-a", key)["api_key"] == "quarantined-secret"


def test_incorrect_encryption_key_fails_closed(tmp_path, monkeypatch):
    path = str(tmp_path / "key-check.db")
    key1 = generate_key()
    monkeypatch.setenv("MODEL_CREDENTIAL_ENCRYPTION_KEY", key1)
    initialize_database(path)
    with transaction(path) as db:
        db.execute("INSERT INTO users (id,identity_provider,provider_sub,created_at,updated_at) VALUES ('u','google','s','t','t')")
        save_user_model_settings(db, "u", "openai", "default", "secret", encryption_key())
    monkeypatch.setenv("MODEL_CREDENTIAL_ENCRYPTION_KEY", generate_key())
    with pytest.raises(CredentialKeyError, match="cannot be decrypted"):
        initialize_database(path)


def test_offline_full_analysis_and_results_survive_online_backup_restore(tmp_path, monkeypatch, fake_run, fake_models):
    from app.backup import backup_database
    from authenticated_app import create_resource_test_app
    db_path = str(tmp_path / "analysis.db")
    monkeypatch.setenv("LLOOM_DB_PATH", db_path)
    with TestClient(create_resource_test_app(get_models=fake_models)) as client:
        upload = client.post("/projects", data={"name": "Offline backup workflow"}, files=[
            ("files", ("reviews.csv", b"doc_id,text,source\n1,Delivery was late,web\n2,Great food,app\n3,Rude staff,web\n", "text/csv"))
        ])
        assert upload.status_code == 201
        project = upload.json()
        dataset = project["datasets"][0]
        config = {"datasetId": dataset["id"], "textColumn": "text", "documentIdColumn": "doc_id",
                  "targetConcepts": "6", "seedPhrase": "", "synthesisRounds": 1, "automaticReview": True}
        draft = client.post(f"/projects/{project['id']}/runs", json=config)
        assert draft.status_code == 201
        run_id = draft.json()["id"]
        assert client.post(f"/runs/{run_id}/start").status_code == 200
        for _ in range(100):
            run = client.get(f"/runs/{run_id}").json()
            if run["status"] in {"Completed", "Failed"}:
                break
            time.sleep(0.05)
        assert run["status"] == "Completed"
        assert client.get(f"/runs/{run_id}/results").json()["documents"]
        assert client.get(f"/runs/{run_id}/export?format=csv").status_code == 200
        assert client.get(f"/runs/{run_id}/export?format=json").status_code == 200

    backup, restored = str(tmp_path / "analysis-backup.sqlite"), str(tmp_path / "analysis-restored.sqlite")
    backup_database(db_path, backup)
    backup_database(backup, restored)
    monkeypatch.setenv("LLOOM_DB_PATH", restored)
    with TestClient(create_resource_test_app(get_models=fake_models)) as restored_client:
        assert restored_client.get(f"/projects/{project['id']}").status_code == 200
        assert restored_client.get(f"/runs/{run_id}").json()["status"] == "Completed"
        assert restored_client.get(f"/runs/{run_id}/results").json()["documents"]
        assert restored_client.get(f"/runs/{run_id}/export?format=json").status_code == 200
