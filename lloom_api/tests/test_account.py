from concurrent.futures import ThreadPoolExecutor
from threading import Event
import secrets

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import app.projects as projects
from app.auth import AuthSettings, CSRF_COOKIE, SESSION_COOKIE, _hash
from app.credentials import encryption_key, generate_key
from app.db import create_dataset, create_job, create_project, create_run, get_user_model_settings, save_user_model_settings, transaction
from app.main import create_app

STAMP = "2026-11-30T12:00:00+00:00"
ORIGIN = "http://localhost:3000"
KEY = "synthetic-account-test-key"


@pytest.fixture
def account_client(monkeypatch, tmp_path):
    path = str(tmp_path / "account.db")
    monkeypatch.setenv("LLOOM_DB_PATH", path)
    monkeypatch.setenv("MODEL_CREDENTIAL_ENCRYPTION_KEY", generate_key())
    settings = AuthSettings("development", ORIGIN, "", "", "", secrets.token_urlsafe(48), False, True)
    with TestClient(create_app(auth_settings=settings)) as client:
        started = client.get("/auth/development/start")
        login = client.post("/auth/development/session", json={"state": started.json()["state"]}, headers={"Origin": ORIGIN})
        assert login.status_code == 200
        yield client, path, settings


def seed_owned_records(path, user_id, prefix="owned"):
    with transaction(path) as db:
        create_project(db, project_id=f"{prefix}-project", name="Project", description="", created_at=STAMP,
                       last_opened_at=STAMP, owner_user_id=user_id)
        create_dataset(db, dataset_id=f"{prefix}-dataset", project_id=f"{prefix}-project", name="data.csv",
                       format="CSV", file_blob=b"id,text\n1,hello\n", columns=["id", "text"],
                       text_columns=["text"], row_count=1, sample_rows=[], id_column="id", created_at=STAMP)
        create_run(db, run_id=f"{prefix}-run", project_id=f"{prefix}-project", dataset_id=f"{prefix}-dataset",
                   name="Analysis", config={}, status="Completed", params={}, generation_estimate=None,
                   score_estimate=None, session_pickle=b"saved-results", created_at=STAMP, updated_at=STAMP)
        create_job(db, job_id=f"{prefix}-job", run_id=f"{prefix}-run", status="Completed", step=None,
                   done=1, total=1, error=None, created_at=STAMP, updated_at=STAMP)


def add_other_user(path):
    with transaction(path) as db:
        db.execute("""INSERT INTO users (id,identity_provider,provider_sub,email,email_verified,name,created_at,updated_at)
            VALUES ('other-user','google','other-sub','other@example.test',1,'Other',?,?)""", (STAMP, STAMP))
        db.execute("INSERT INTO sessions VALUES ('other-session','other-user','other-csrf',?,?)", (STAMP, "2099-01-01T00:00:00+00:00"))
        create_project(db, project_id="other-project", name="Other", description="", created_at=STAMP,
                       last_opened_at=STAMP, owner_user_id="other-user")
        create_dataset(db, dataset_id="other-dataset", project_id="other-project", name="other.csv", format="CSV",
                       file_blob=b"id,text\n1,keep\n", columns=["id", "text"], text_columns=["text"], row_count=1,
                       sample_rows=[], id_column="id", created_at=STAMP)
        create_run(db, run_id="other-run", project_id="other-project", dataset_id="other-dataset", name="Keep",
                   config={}, status="Completed", params={}, generation_estimate=None, score_estimate=None,
                   session_pickle=b"keep-results", created_at=STAMP, updated_at=STAMP)
        create_job(db, job_id="other-job", run_id="other-run", status="Completed", step=None, done=1, total=1,
                   error=None, created_at=STAMP, updated_at=STAMP)


def test_remove_saved_credentials_is_idempotent_and_preserves_account_data(account_client):
    client, path, _ = account_client
    user_id = client.get("/auth/me").json()["id"]
    seed_owned_records(path, user_id)
    add_other_user(path)
    with transaction(path) as db:
        save_user_model_settings(db, user_id, "openai", "default", KEY, encryption_key())
        save_user_model_settings(db, "other-user", "openai", "default", "unrelated-account-key", encryption_key())
        sentinel = tuple(db.execute("SELECT ciphertext,nonce,format_version FROM credential_key_check").fetchone())
    headers = {"Origin": ORIGIN}
    for _ in range(2):
        response = client.delete("/settings/models", headers=headers)
        assert response.status_code == 204
    assert client.get("/settings/models").json()["credentialSource"] == "none"
    with transaction(path) as db:
        assert db.execute("SELECT 1 FROM user_model_settings WHERE user_id=?", (user_id,)).fetchone() is None
        assert tuple(db.execute("SELECT ciphertext,nonce,format_version FROM credential_key_check").fetchone()) == sentinel
        assert get_user_model_settings(db, "other-user", encryption_key())["api_key"] == "unrelated-account-key"
        assert db.execute("SELECT session_pickle FROM runs WHERE id='owned-run'").fetchone()[0] == b"saved-results"
        assert db.execute("SELECT count(*) FROM projects WHERE owner_user_id=?", (user_id,)).fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM projects WHERE owner_user_id='other-user'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM sessions WHERE user_id='other-user'").fetchone()[0] == 1


def test_credential_removal_requires_csrf_and_hosted_user_never_uses_operator_key(account_client, monkeypatch):
    client, path, _ = account_client
    user_id = client.get("/auth/me").json()["id"]
    with transaction(path) as db:
        db.execute("UPDATE users SET identity_provider='google' WHERE id=?", (user_id,))
        save_user_model_settings(db, user_id, "openai", "default", KEY, encryption_key())
    csrf = client.cookies.get(CSRF_COOKIE)
    client.cookies.delete(CSRF_COOKIE)
    assert client.delete("/settings/models", headers={"Origin": ORIGIN}).status_code == 403
    client.cookies.set(CSRF_COOKIE, csrf)
    monkeypatch.setenv("OPENAI_API_KEY", "operator-secret-never-inherited")
    assert client.delete("/settings/models", headers={"Origin": ORIGIN}).status_code == 204
    state = client.get("/settings/models").json()
    assert state["credentialSource"] == "none" and state["hasKey"] is False
    assert "operator-secret-never-inherited" not in client.get("/settings/models").text
    with pytest.raises(HTTPException, match="No model configured"):
        client.app.state.get_models_for_user({"id": user_id, "identity_provider": "google"})


def test_account_delete_revokes_every_session_clears_cookies_and_preserves_other_account(account_client):
    client, path, _ = account_client
    user_id = client.get("/auth/me").json()["id"]
    seed_owned_records(path, user_id)
    add_other_user(path)
    with transaction(path) as db:
        save_user_model_settings(db, user_id, "openai", "default", KEY, encryption_key())
        save_user_model_settings(db, "other-user", "openai", "default", "other-user-key", encryption_key())
        db.execute("INSERT INTO sessions VALUES ('second-session',?,'second-csrf',?,?)", (user_id, STAMP, "2099-01-01T00:00:00+00:00"))
        sentinel = db.execute("SELECT count(*) FROM credential_key_check").fetchone()[0]
        legacy = db.execute("SELECT count(*) FROM legacy_model_credentials").fetchone()[0]
    response = client.delete("/auth/account", headers={"Origin": ORIGIN})
    assert response.status_code == 204
    cookies = response.headers.get_list("set-cookie")
    assert len(cookies) == 2 and all("Max-Age=0" in cookie for cookie in cookies)
    assert client.get("/auth/me").status_code == 401
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM users WHERE id=?", (user_id,)).fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM sessions WHERE user_id=?", (user_id,)).fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM projects WHERE owner_user_id=?", (user_id,)).fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM datasets WHERE project_id='owned-project'").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM runs WHERE project_id='owned-project'").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM jobs WHERE run_id='owned-run'").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM user_model_settings WHERE user_id=?", (user_id,)).fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM projects WHERE owner_user_id='other-user'").fetchone()[0] == 1
        assert db.execute("SELECT session_pickle FROM runs WHERE id='other-run'").fetchone()[0] == b"keep-results"
        assert db.execute("SELECT count(*) FROM user_model_settings WHERE user_id='other-user'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM credential_key_check").fetchone()[0] == sentinel
        assert db.execute("SELECT count(*) FROM legacy_model_credentials").fetchone()[0] == legacy


@pytest.mark.parametrize("active", ["run", "job"])
def test_account_delete_rejects_any_active_run_or_job(account_client, active):
    client, path, _ = account_client
    user_id = client.get("/auth/me").json()["id"]
    seed_owned_records(path, user_id)
    with transaction(path) as db:
        db.execute("UPDATE runs SET status='Completed' WHERE id='owned-run'")
        db.execute("UPDATE jobs SET status='Completed' WHERE id='owned-job'")
        db.execute(f"UPDATE {'runs' if active == 'run' else 'jobs'} SET status='Running' WHERE id='owned-{active}'")
    response = client.delete("/auth/account", headers={"Origin": ORIGIN})
    assert response.status_code == 409
    assert client.get("/auth/me").status_code == 200
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE owner_user_id=?", (user_id,)).fetchone()[0] == 1


def test_account_delete_rolls_back_every_table_on_failure(account_client):
    client, path, _ = account_client
    user_id = client.get("/auth/me").json()["id"]
    seed_owned_records(path, user_id)
    with transaction(path) as db:
        save_user_model_settings(db, user_id, "openai", "default", KEY, encryption_key())
        db.execute("CREATE TRIGGER stop_account_delete BEFORE DELETE ON projects BEGIN SELECT RAISE(ABORT,'injected'); END")
    response = client.delete("/auth/account", headers={"Origin": ORIGIN})
    assert response.status_code == 500
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM users WHERE id=?", (user_id,)).fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM sessions WHERE user_id=?", (user_id,)).fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM jobs WHERE run_id='owned-run'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM runs WHERE id='owned-run'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM datasets WHERE id='owned-dataset'").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM user_model_settings WHERE user_id=?", (user_id,)).fetchone()[0] == 1


def test_same_google_subject_can_sign_in_again_only_as_a_fresh_account(account_client):
    client, path, _ = account_client
    old_id = client.get("/auth/me").json()["id"]
    old_session = client.cookies.get(SESSION_COOKIE)
    seed_owned_records(path, old_id)
    assert client.delete("/auth/account", headers={"Origin": ORIGIN}).status_code == 204
    # Simulate a late OAuth callback carrying the revoked browser cookie. Session
    # rotation must issue a new token tied only to the newly provisioned user ID.
    client.cookies.set(SESSION_COOKIE, old_session, domain="testserver.local", path="/")
    started = client.get("/auth/development/start")
    login = client.post("/auth/development/session", json={"state": started.json()["state"]}, headers={"Origin": ORIGIN})
    assert login.status_code == 200
    new_id = client.get("/auth/me").json()["id"]
    new_session = client.cookies.get(SESSION_COOKIE)
    assert new_id != old_id
    assert new_session != old_session
    assert client.get("/projects").json() == []
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM projects WHERE owner_user_id=?", (old_id,)).fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM user_model_settings WHERE user_id=?", (new_id,)).fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM sessions WHERE token_hash=?", (_hash(old_session),)).fetchone()[0] == 0
        assert db.execute("SELECT user_id FROM sessions WHERE token_hash=?", (_hash(new_session),)).fetchone()[0] == new_id


def test_delete_serializes_against_an_authenticated_project_upload(account_client, monkeypatch):
    client, path, settings = account_client
    user_id = client.get("/auth/me").json()["id"]
    delete_entered = Event()
    release_delete = Event()
    upload_prepared = Event()
    original_delete = __import__("app.auth", fromlist=["delete_user_records"]).delete_user_records
    original_prepare = projects.prepare_dataset_batch

    def paused_delete(connection, owner_id):
        delete_entered.set()
        assert release_delete.wait(5)
        original_delete(connection, owner_id)

    async def observed_prepare(uploads, limits):
        result = await original_prepare(uploads, limits)
        upload_prepared.set()
        return result

    import app.auth as auth
    monkeypatch.setattr(auth, "delete_user_records", paused_delete)
    monkeypatch.setattr(projects, "prepare_dataset_batch", observed_prepare)
    second = TestClient(create_app(auth_settings=settings))
    second.__enter__()
    second.cookies.set(SESSION_COOKIE, client.cookies.get(SESSION_COOKIE))
    second.cookies.set(CSRF_COOKIE, client.cookies.get(CSRF_COOKIE))
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            deleting = pool.submit(client.delete, "/auth/account", headers={"Origin": ORIGIN})
            assert delete_entered.wait(5)
            creating = pool.submit(second.post, "/projects", data={"name": "race"},
                                   files={"files": ("x.csv", b"id,text\n1,hello\n", "text/csv")},
                                   headers={"Origin": ORIGIN})
            assert upload_prepared.wait(5)
            release_delete.set()
            assert deleting.result(timeout=5).status_code == 204
            assert creating.result(timeout=5).status_code == 401
    finally:
        release_delete.set()
        second.__exit__(None, None, None)
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM users WHERE id=?", (user_id,)).fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM projects WHERE owner_user_id=?", (user_id,)).fetchone()[0] == 0


def test_worker_with_a_deleted_run_returns_without_recreating_rows(account_client):
    client, path, _ = account_client
    user_id = client.get("/auth/me").json()["id"]
    seed_owned_records(path, user_id)
    with transaction(path) as db:
        db.execute("UPDATE jobs SET status='Completed' WHERE id='owned-job'")
    assert client.delete("/auth/account", headers={"Origin": ORIGIN}).status_code == 204
    client.app.state.job_manager._work("owned-job", "owned-run", lambda *_: None)
    with transaction(path) as db:
        assert db.execute("SELECT count(*) FROM runs WHERE id='owned-run'").fetchone()[0] == 0
        assert db.execute("SELECT count(*) FROM jobs WHERE id='owned-job'").fetchone()[0] == 0
