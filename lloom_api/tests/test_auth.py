import secrets
import sqlite3
import time
from datetime import datetime, timezone

import pytest
from fastapi import FastAPI, Response
from fastapi.testclient import TestClient

from app.auth import AuthSettings, CSRF_COOKIE, OAUTH_COOKIE, SESSION_COOKIE, _hash, _safe_return_to, _set_auth_cookies, configure_auth, validate_auth_settings
from app.db import transaction
from app.main import create_app

from authlib.integrations.starlette_client.apps import StarletteOAuth2App
from joserfc import jwt
from joserfc.jwk import generate_key


def local_settings(*, enabled=True, secret=None):
    return AuthSettings(
        app_env="development", app_origin="http://localhost:3000", google_client_id="",
        google_client_secret="", google_redirect_uri="",
        oauth_transaction_secret=secret or secrets.token_urlsafe(48),
        session_cookie_secure=False, dev_auth_bypass=enabled,
    )


@pytest.fixture
def local_client(monkeypatch, tmp_path):
    path = str(tmp_path / "auth.db")
    monkeypatch.setenv("LLOOM_DB_PATH", path)
    app = create_app(auth_settings=local_settings())
    with TestClient(app) as client:
        yield client, path


def sign_in(client, return_to="/"):
    started = client.get("/auth/development/start", params={"returnTo": return_to})
    assert started.status_code == 200
    state = started.json()["state"]
    response = client.post(
        "/auth/development/session", json={"state": state},
        headers={"Origin": "http://localhost:3000"},
    )
    return response, state


def test_development_login_uses_opaque_persisted_session_and_logout_revokes_it(local_client):
    client, path = local_client
    response, _ = sign_in(client, "/settings/models")
    assert response.status_code == 200
    assert response.json() == {"returnTo": "/settings/models"}
    assert "HttpOnly" in response.headers.get("set-cookie", "")
    raw_session = client.cookies.get(SESSION_COOKIE)
    raw_csrf = client.cookies.get(CSRF_COOKIE)
    assert raw_session and raw_csrf
    assert client.get("/auth/me").json()["email"] == "developer@localhost"
    with sqlite3.connect(path) as db:
        session_hash, csrf_hash = db.execute("SELECT token_hash, csrf_token_hash FROM sessions").fetchone()
        assert session_hash == _hash(raw_session) and raw_session not in session_hash
        assert csrf_hash == _hash(raw_csrf) and raw_csrf not in csrf_hash
        expiry = datetime.fromisoformat(db.execute("SELECT expires_at FROM sessions").fetchone()[0])
        assert (expiry - datetime.now(timezone.utc)).days in {6, 7}
    logged_out = client.post("/auth/logout", headers={"Origin": "http://localhost:3000"})
    assert logged_out.status_code == 204
    assert client.get("/auth/me").status_code == 401
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT count(*) FROM sessions").fetchone()[0] == 0


def test_development_login_defaults_to_dashboard_and_preserves_valid_return_to(local_client):
    client, _ = local_client
    started = client.get("/auth/development/start")
    assert started.status_code == 200
    assert started.json()["returnTo"] == "/"
    state = started.json()["state"]
    response = client.post(
        "/auth/development/session", json={"state": state},
        headers={"Origin": "http://localhost:3000"},
    )
    assert response.status_code == 200
    assert response.json() == {"returnTo": "/"}

    started = client.get("/auth/development/start", params={"returnTo": "/settings/models"})
    state = started.json()["state"]
    response = client.post(
        "/auth/development/session", json={"state": state},
        headers={"Origin": "http://localhost:3000"},
    )
    assert response.status_code == 200
    assert response.json() == {"returnTo": "/settings/models"}


def test_development_login_requires_origin_and_cannot_replay_state(local_client):
    client, _ = local_client
    started = client.get("/auth/development/start")
    state = started.json()["state"]
    assert client.post("/auth/development/session", json={"state": state}, headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.post("/auth/development/session", json={"state": state}, headers={"Origin": "http://localhost:3000"}).status_code == 200
    assert client.post("/auth/development/session", json={"state": state}, headers={"Origin": "http://localhost:3000"}).status_code == 403


def test_oauth_transaction_expires_before_a_signed_cookie(local_client):
    client, path = local_client
    started = client.get("/auth/development/start")
    state = started.json()["state"]
    with transaction(path) as connection:
        connection.execute("UPDATE oauth_transactions SET expires_at='2000-01-01T00:00:00+00:00'")
    response = client.post(
        "/auth/development/session", json={"state": state},
        headers={"Origin": "http://localhost:3000"},
    )
    assert response.status_code == 403
    assert client.get("/auth/me").status_code == 401


def test_expired_server_session_is_rejected_and_removed(local_client):
    client, path = local_client
    sign_in(client)
    with transaction(path) as connection:
        connection.execute("UPDATE sessions SET expires_at='2000-01-01T00:00:00+00:00'")
    assert client.get("/auth/me").status_code == 401
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT count(*) FROM sessions").fetchone()[0] == 0


def test_unsafe_authenticated_requests_require_csrf_and_matching_origin(local_client):
    client, _ = local_client
    sign_in(client)
    assert client.post("/auth/logout").status_code == 403
    assert client.post("/auth/logout", headers={"Origin": "https://evil.example"}).status_code == 403
    saved = client.cookies.get(CSRF_COOKIE)
    session_token = client.cookies.get(SESSION_COOKIE)
    client.cookies.clear()
    client.cookies.set(SESSION_COOKIE, session_token)
    client.cookies.set(CSRF_COOKIE, "wrong")
    assert client.post("/auth/logout", headers={"Origin": "http://localhost:3000"}).status_code == 403
    client.cookies.set(CSRF_COOKIE, saved)
    assert client.post("/auth/logout", headers={"Origin": "http://localhost:3000"}).status_code == 204


def test_project_metadata_mutations_require_csrf(local_client):
    client, _ = local_client
    sign_in(client)
    headers = {"Origin": "http://localhost:3000"}
    saved_csrf = client.cookies.get(CSRF_COOKIE)
    client.cookies.delete(CSRF_COOKIE)
    assert client.patch("/projects/missing", json={"name": "Name", "description": ""}, headers=headers).status_code == 403
    assert client.delete("/projects/missing", headers=headers).status_code == 403
    client.cookies.set(CSRF_COOKIE, saved_csrf)
    # A valid Origin and session-bound CSRF token pass authentication and reach
    # the route, where the inaccessible project is consistently reported as 404.
    assert client.patch("/projects/missing", json={"name": "Name", "description": ""}, headers=headers).status_code == 404
    assert client.delete("/projects/missing", headers=headers).status_code == 404


def test_dataset_mutations_require_csrf(local_client):
    client, _ = local_client
    sign_in(client)
    headers = {"Origin": "http://localhost:3000"}
    saved_csrf = client.cookies.get(CSRF_COOKIE)
    client.cookies.delete(CSRF_COOKIE)
    upload = client.post(
        "/projects/missing/datasets",
        files=[("files", ("x.csv", b"id,text\n1,hi\n", "text/csv"))],
        headers=headers,
    )
    delete = client.delete("/projects/missing/datasets/missing", headers=headers)
    assert upload.status_code == 403
    assert delete.status_code == 403
    client.cookies.set(CSRF_COOKIE, saved_csrf)
    assert client.post(
        "/projects/missing/datasets",
        files=[("files", ("x.csv", b"id,text\n1,hi\n", "text/csv"))],
        headers=headers,
    ).status_code == 404
    assert client.delete("/projects/missing/datasets/missing", headers=headers).status_code == 404


def test_run_metadata_and_deletion_mutations_require_csrf(local_client):
    client, _ = local_client
    sign_in(client)
    headers = {"Origin": "http://localhost:3000"}
    saved_csrf = client.cookies.get(CSRF_COOKIE)
    client.cookies.delete(CSRF_COOKIE)
    assert client.patch("/runs/missing/metadata", json={"name": "Name"}, headers=headers).status_code == 403
    assert client.delete("/runs/missing", headers=headers).status_code == 403
    client.cookies.set(CSRF_COOKIE, saved_csrf)
    assert client.patch("/runs/missing/metadata", json={"name": "Name"}, headers=headers).status_code == 404
    assert client.delete("/runs/missing", headers=headers).status_code == 404


def test_account_and_credential_deletion_require_csrf(local_client):
    client, _ = local_client
    sign_in(client)
    headers = {"Origin": "http://localhost:3000"}
    saved_csrf = client.cookies.get(CSRF_COOKIE)
    client.cookies.delete(CSRF_COOKIE)
    assert client.delete("/auth/account", headers=headers).status_code == 403
    assert client.delete("/settings/models", headers=headers).status_code == 403
    assert client.delete("/auth/account", headers={"Origin": "https://evil.example"}).status_code == 403
    client.cookies.set(CSRF_COOKIE, saved_csrf)
    assert client.delete("/settings/models", headers=headers).status_code == 204
    assert client.delete("/auth/account", headers=headers).status_code == 204
    assert client.get("/auth/me").status_code == 401


def test_auth_required_on_every_resource_route(local_client):
    client, _ = local_client
    checks = [
        ("get", "/projects"), ("post", "/projects"),
        ("patch", "/projects/not-real"), ("delete", "/projects/not-real"),
        ("post", "/projects/not-real/datasets"),
        ("delete", "/projects/not-real/datasets/not-real"),
        ("get", "/settings/models"), ("put", "/settings/models"), ("delete", "/settings/models"),
        ("delete", "/auth/account"),
        ("post", "/settings/models/test"), ("post", "/projects/not-real/runs"),
        ("patch", "/runs/not-real"), ("post", "/runs/not-real/start"),
        ("patch", "/runs/not-real/metadata"), ("delete", "/runs/not-real"),
        ("get", "/runs/not-real"), ("get", "/runs/not-real/results"),
        ("get", "/runs/not-real/export?format=csv"), ("get", "/jobs/not-real"),
        ("post", "/runs/not-real/cancel"),
    ]
    for method, path in checks:
        response = getattr(client, method)(path)
        assert response.status_code == 401, (method, path, response.status_code, response.text)
    assert client.get("/health").status_code == 200
    assert client.get("/ready").status_code == 200


@pytest.mark.parametrize(("settings", "message"), [
    (AuthSettings("production", "https://example.test", "id", "client-secret", "https://example.test/api/auth/google/callback", "t0k3n-secret-distinct-value-0123456789abcdef-abcdefghijkl", True, True), "only allowed"),
    (AuthSettings("production", "https://example.test", "id", "client-secret", "https://example.test/api/auth/google/callback", "t0k3n-secret-distinct-value-0123456789abcdef-abcdefghijkl", False, False), "SESSION_COOKIE_SECURE"),
    (AuthSettings("production", "https://example.test", "id", "t0k3n-secret-distinct-value-0123456789abcdef-abcdefghijkl", "https://example.test/api/auth/google/callback", "t0k3n-secret-distinct-value-0123456789abcdef-abcdefghijkl", True, False), "separate"),
])
def test_production_rejects_development_or_insecure_auth_configuration(settings, message):
    with pytest.raises(RuntimeError, match=message):
        validate_auth_settings(settings)


def test_production_session_cookies_are_secure_httponly_and_seven_days():
    settings = AuthSettings(
        app_env="production", app_origin="https://example.test", google_client_id="id",
        google_client_secret="client-secret", google_redirect_uri="https://example.test/api/auth/google/callback",
        oauth_transaction_secret=secrets.token_urlsafe(48), session_cookie_secure=True, dev_auth_bypass=False,
    )
    response = Response()
    _set_auth_cookies(response, "opaque-session", "opaque-csrf", settings)
    headers = response.headers.getlist("set-cookie")
    assert len(headers) == 2
    assert all("Secure" in header and "HttpOnly" in header and "SameSite=lax" in header for header in headers)
    assert all("Max-Age=604800" in header for header in headers)
    app = FastAPI()
    configure_auth(app, settings)
    session_middleware = next(item for item in app.user_middleware if item.cls.__name__ == "SessionMiddleware")
    assert session_middleware.kwargs == {
        "secret_key": settings.oauth_transaction_secret,
        "session_cookie": OAUTH_COOKIE,
        "max_age": 600,
        "same_site": "lax",
        "https_only": True,
    }


def test_development_auth_is_off_by_default_and_local_only(monkeypatch, tmp_path):
    monkeypatch.setenv("LLOOM_DB_PATH", str(tmp_path / "disabled.db"))
    settings = local_settings(enabled=False)
    app = create_app(auth_settings=settings)
    with TestClient(app) as client:
        assert client.get("/auth/development/start").status_code == 404


@pytest.mark.parametrize("candidate", ["https://evil.example", "//evil.example/path", r"/\\evil.example", "/%5c%5cevil.example", "/safe\r\nLocation:https://evil.example"])
def test_return_to_rejects_external_or_ambiguous_redirects(candidate):
    assert _safe_return_to(candidate) == "/"


def test_google_callback_uses_mocked_discovery_token_exchange_and_signing_keys(monkeypatch, tmp_path):
    path = str(tmp_path / "google.db")
    monkeypatch.setenv("LLOOM_DB_PATH", path)
    client_id = "offline-client-id"
    settings = AuthSettings(
        app_env="development", app_origin="http://localhost:3000", google_client_id=client_id,
        google_client_secret="offline-google-secret", google_redirect_uri="http://localhost:3000/api/auth/google/callback",
        oauth_transaction_secret=secrets.token_urlsafe(48), session_cookie_secure=False, dev_auth_bypass=True,
    )
    signing_key = generate_key("RSA", 2048, parameters={"kid": "offline-test-key"})
    now = int(time.time())
    nonce_by_state = {}
    discovery = {
        "issuer": "https://accounts.google.com",
        "authorization_endpoint": "https://accounts.google.com/o/oauth2/v2/auth",
        "token_endpoint": "https://oauth2.googleapis.com/token",
        "jwks_uri": "https://www.googleapis.com/oauth2/v3/certs",
        "id_token_signing_alg_values_supported": ["RS256"],
    }

    async def fake_discovery(self):
        return discovery

    async def fake_jwks(self, force=False):
        return {"keys": [signing_key.as_dict(private=False)]}

    async def fake_exchange(self, redirect_uri=None, **kwargs):
        state = kwargs["state"]
        id_token = jwt.encode(
            {"alg": "RS256", "kid": "offline-test-key"},
            {
                "iss": "https://accounts.google.com", "sub": "stable-google-sub",
                "aud": client_id, "exp": now + 600, "iat": now,
                "nonce": nonce_by_state[state], "email": "person@example.test",
                "email_verified": True, "name": "Offline Person",
            },
            signing_key,
        )
        return {"id_token": id_token}

    original_redirect = StarletteOAuth2App.authorize_redirect

    async def capture_redirect(self, request, redirect_uri=None, **kwargs):
        nonce_by_state[kwargs["state"]] = kwargs["nonce"]
        return await original_redirect(self, request, redirect_uri, **kwargs)

    monkeypatch.setattr(StarletteOAuth2App, "load_server_metadata", fake_discovery)
    monkeypatch.setattr(StarletteOAuth2App, "fetch_jwk_set", fake_jwks)
    monkeypatch.setattr(StarletteOAuth2App, "fetch_access_token", fake_exchange)
    monkeypatch.setattr(StarletteOAuth2App, "authorize_redirect", capture_redirect)
    app = create_app(auth_settings=settings)
    with TestClient(app, follow_redirects=False) as client:
        local, _ = sign_in(client)
        assert local.status_code == 200
        old_session = client.cookies.get(SESSION_COOKIE)
        started = client.get("/auth/google/start", params={"returnTo": "/settings/models"})
        assert started.status_code == 302
        assert started.headers["location"].startswith("https://accounts.google.com/")
        state = next(iter(nonce_by_state))
        callback = client.get("/auth/google/callback", params={"code": "offline-code", "state": state})
        assert callback.status_code == 200
        assert callback.json() == {"returnTo": "/settings/models"}
        assert client.get("/auth/me").json() == {
            "id": client.get("/auth/me").json()["id"], "identityProvider": "google", "name": "Offline Person",
            "email": "person@example.test", "emailVerified": True, "picture": None,
        }
        assert client.cookies.get(SESSION_COOKIE) != old_session
        default_start = client.get("/auth/google/start")
        assert default_start.status_code == 302
        default_state = next(item for item in nonce_by_state if item != state)
        default_callback = client.get(
            "/auth/google/callback", params={"code": "offline-code", "state": default_state}
        )
        assert default_callback.status_code == 200
        assert default_callback.json() == {"returnTo": "/"}
        replay = client.get("/auth/google/callback", params={"code": "offline-code", "state": state})
        assert replay.status_code == 401
        invalid = client.get("/auth/google/start")
        invalid_state = next(reversed(nonce_by_state))
        nonce_by_state[invalid_state] = "wrong-nonce"
        failed = client.get("/auth/google/callback", params={"code": "offline-code", "state": invalid_state})
        assert failed.status_code == 401
    with sqlite3.connect(path) as db:
        assert db.execute("SELECT provider_sub, email FROM users WHERE identity_provider='google'").fetchone() == ("stable-google-sub", "person@example.test")
        assert db.execute("SELECT count(*) FROM sessions").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM oauth_transactions").fetchone()[0] == 0
        assert "access_token" not in {row[1] for row in db.execute("PRAGMA table_info(users)")}
