"""Google OIDC login and SQLite-backed application sessions."""

from __future__ import annotations

import hashlib
import hmac
import os
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from urllib.parse import unquote, urlsplit
from uuid import uuid4

from authlib.integrations.starlette_client import OAuth
from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from starlette.middleware.sessions import SessionMiddleware

from app.db import delete_user_records, transaction, user_exists, user_has_active_work

SESSION_COOKIE = "lloom_session"
CSRF_COOKIE = "lloom_csrf"
OAUTH_COOKIE = "lloom_oauth_transaction"
SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
OAUTH_TTL_SECONDS = 10 * 60
GOOGLE_DISCOVERY_URL = "https://accounts.google.com/.well-known/openid-configuration"

router = APIRouter(prefix="/auth", tags=["authentication"])


@dataclass(frozen=True)
class AuthSettings:
    app_env: str
    app_origin: str
    google_client_id: str
    google_client_secret: str
    google_redirect_uri: str
    oauth_transaction_secret: str
    session_cookie_secure: bool
    dev_auth_bypass: bool


def settings_from_env() -> AuthSettings:
    app_env = os.getenv("APP_ENV", "development").strip().lower()
    default_origin = "http://localhost:3000" if app_env == "development" else ""
    secure_setting = os.getenv("SESSION_COOKIE_SECURE")
    return AuthSettings(
        app_env=app_env,
        app_origin=os.getenv("APP_ORIGIN", default_origin).rstrip("/"),
        google_client_id=os.getenv("GOOGLE_CLIENT_ID", "").strip(),
        google_client_secret=os.getenv("GOOGLE_CLIENT_SECRET", "").strip(),
        google_redirect_uri=os.getenv("GOOGLE_REDIRECT_URI", "").strip(),
        oauth_transaction_secret=os.getenv("OAUTH_TRANSACTION_SECRET", ""),
        session_cookie_secure=(secure_setting.lower() == "true") if secure_setting else app_env == "production",
        dev_auth_bypass=os.getenv("LLM_DEV_AUTH_BYPASS", "false").strip().lower() == "true",
    )


def validate_auth_settings(settings: AuthSettings) -> None:
    if settings.app_env not in {"development", "production"}:
        raise RuntimeError("APP_ENV must be development or production.")
    origin = urlsplit(settings.app_origin)
    if (
        not origin.scheme
        or not origin.netloc
        or origin.username
        or origin.password
        or origin.path
        or origin.query
        or origin.fragment
    ):
        raise RuntimeError("APP_ORIGIN must be a valid origin without a path or credentials.")
    secret = settings.oauth_transaction_secret
    if secret and (
        len(secret) < 32
        or len(set(secret)) < 12
        or secret.lower() in {"change-me", "development-secret", "secret"}
    ):
        raise RuntimeError("OAUTH_TRANSACTION_SECRET must be a unique random value of at least 32 characters.")
    has_google_setting = any((settings.google_client_id, settings.google_client_secret, settings.google_redirect_uri))
    if has_google_setting and not all((settings.google_client_id, settings.google_client_secret, settings.google_redirect_uri)):
        raise RuntimeError("Google OAuth configuration requires client ID, client secret, and redirect URI.")
    if has_google_setting and not secret:
        raise RuntimeError("OAUTH_TRANSACTION_SECRET is required when Google OAuth is configured.")
    if settings.google_client_secret and secret and settings.google_client_secret == secret:
        raise RuntimeError("OAUTH_TRANSACTION_SECRET must be separate from the Google client secret.")
    if settings.dev_auth_bypass:
        if settings.app_env != "development":
            raise RuntimeError("LLM_DEV_AUTH_BYPASS is only allowed when APP_ENV=development.")
        if not secret:
            raise RuntimeError("OAUTH_TRANSACTION_SECRET is required for development authentication.")
        parsed_origin = urlsplit(settings.app_origin)
        if parsed_origin.scheme != "http" or parsed_origin.hostname not in {"localhost", "127.0.0.1"}:
            raise RuntimeError("Development authentication is restricted to localhost over HTTP.")
    if settings.app_env == "production":
        if settings.dev_auth_bypass:
            raise RuntimeError("Production cannot enable development authentication.")
        if not settings.google_client_id or not settings.google_client_secret or not settings.google_redirect_uri:
            raise RuntimeError("Production requires complete Google OAuth configuration.")
        if len(secret) < 32:
            raise RuntimeError("Production requires a random OAUTH_TRANSACTION_SECRET of at least 32 characters.")
        if not settings.session_cookie_secure:
            raise RuntimeError("Production requires SESSION_COOKIE_SECURE=true.")
        if urlsplit(settings.app_origin).scheme != "https":
            raise RuntimeError("Production APP_ORIGIN must use HTTPS.")
    if settings.google_redirect_uri and settings.google_redirect_uri != f"{settings.app_origin}/api/auth/google/callback":
        raise RuntimeError("GOOGLE_REDIRECT_URI must match the public Next.js callback URL exactly.")


def configure_auth(app, settings: AuthSettings) -> None:
    app.state.auth_settings = settings
    app.state.google_oauth = None
    if settings.oauth_transaction_secret:
        app.add_middleware(
            SessionMiddleware,
            secret_key=settings.oauth_transaction_secret,
            session_cookie=OAUTH_COOKIE,
            max_age=OAUTH_TTL_SECONDS,
            same_site="lax",
            https_only=settings.session_cookie_secure,
        )
    if settings.google_client_id and settings.google_client_secret:
        oauth = OAuth()
        oauth.register(
            name="google",
            client_id=settings.google_client_id,
            client_secret=settings.google_client_secret,
            server_metadata_url=GOOGLE_DISCOVERY_URL,
            client_kwargs={"scope": "openid email profile"},
        )
        app.state.google_oauth = oauth


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _timestamp(value: datetime) -> str:
    return value.isoformat()


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _safe_return_to(value: str | None) -> str:
    if not value:
        return "/"
    decoded = unquote(value)
    parsed = urlsplit(decoded)
    if (
        not decoded.startswith("/")
        or decoded.startswith("//")
        or "\\" in decoded
        or parsed.scheme
        or parsed.netloc
        or any(ord(char) < 32 for char in decoded)
    ):
        return "/"
    return decoded


def _create_oauth_transaction(request: Request, state: str, return_to: str, flow_type: str) -> None:
    expires_at = _timestamp(_now() + timedelta(seconds=OAUTH_TTL_SECONDS))
    with transaction(request.app.state.db_path) as connection:
        connection.execute("DELETE FROM oauth_transactions WHERE expires_at <= ?", (_timestamp(_now()),))
        connection.execute(
            "INSERT INTO oauth_transactions (state_hash, return_to, flow_type, expires_at) VALUES (?, ?, ?, ?)",
            (_hash(state), return_to, flow_type, expires_at),
        )


def _consume_oauth_transaction(request: Request, state: str, flow_type: str) -> str | None:
    with transaction(request.app.state.db_path) as connection:
        row = connection.execute(
            "SELECT return_to FROM oauth_transactions WHERE state_hash = ? AND flow_type = ? AND expires_at > ?",
            (_hash(state), flow_type, _timestamp(_now())),
        ).fetchone()
        if row is None:
            return None
        deleted = connection.execute(
            "DELETE FROM oauth_transactions WHERE state_hash = ? AND flow_type = ?",
            (_hash(state), flow_type),
        ).rowcount
        return row["return_to"] if deleted == 1 else None


def _upsert_user(request: Request, *, provider: str, subject: str, email: str | None,
                 email_verified: bool, name: str | None, picture_url: str | None) -> dict:
    now = _timestamp(_now())
    user_id = str(uuid4())
    with transaction(request.app.state.db_path) as connection:
        connection.execute(
            """INSERT INTO users (id, identity_provider, provider_sub, email, email_verified, name, picture_url, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(identity_provider, provider_sub) DO UPDATE SET
                 email=excluded.email, email_verified=excluded.email_verified, name=excluded.name,
                 picture_url=excluded.picture_url, updated_at=excluded.updated_at""",
            (user_id, provider, subject, email, int(email_verified), name, picture_url, now, now),
        )
        row = connection.execute(
            "SELECT id, identity_provider, provider_sub, email, email_verified, name, picture_url FROM users WHERE identity_provider=? AND provider_sub=?",
            (provider, subject),
        ).fetchone()
    return dict(row)


def _new_session(request: Request, user_id: str, old_session_token: str | None = None) -> tuple[str, str]:
    token = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(32)
    now = _now()
    expires_at = _timestamp(now + timedelta(days=7))
    with transaction(request.app.state.db_path, immediate=True) as connection:
        if old_session_token:
            connection.execute("DELETE FROM sessions WHERE token_hash = ?", (_hash(old_session_token),))
        connection.execute(
            "INSERT INTO sessions (token_hash, user_id, csrf_token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
            (_hash(token), user_id, _hash(csrf_token), _timestamp(now), expires_at),
        )
        connection.execute("DELETE FROM sessions WHERE expires_at <= ?", (_timestamp(now),))
    return token, csrf_token


def _set_auth_cookies(response: Response, token: str, csrf_token: str, settings: AuthSettings) -> None:
    common = {
        "path": "/",
        "secure": settings.session_cookie_secure,
        "httponly": True,
        "samesite": "lax",
    }
    response.set_cookie(SESSION_COOKIE, token, max_age=SESSION_TTL_SECONDS, **common)
    response.set_cookie(CSRF_COOKIE, csrf_token, max_age=SESSION_TTL_SECONDS, **common)


def _clear_auth_cookies(response: Response, settings: AuthSettings) -> None:
    for name in (SESSION_COOKIE, CSRF_COOKIE):
        response.delete_cookie(name, path="/", secure=settings.session_cookie_secure, httponly=True, samesite="lax")


def _read_session(request: Request, *, check_csrf: bool) -> tuple[dict, str]:
    token = request.cookies.get(SESSION_COOKIE, "")
    if len(token) < 32:
        raise HTTPException(status_code=401, detail="Authentication required.")
    now = _timestamp(_now())
    with transaction(request.app.state.db_path) as connection:
        row = connection.execute(
            """SELECT u.id, u.identity_provider, u.provider_sub, u.email, u.email_verified, u.name,
                      u.picture_url, s.csrf_token_hash, s.expires_at
               FROM sessions s JOIN users u ON u.id=s.user_id
               WHERE s.token_hash=? AND s.expires_at > ?""",
            (_hash(token), now),
        ).fetchone()
    if row is None:
        with transaction(request.app.state.db_path) as connection:
            connection.execute("DELETE FROM sessions WHERE token_hash=? OR expires_at <= ?", (_hash(token), now))
        raise HTTPException(status_code=401, detail="Your session has expired. Sign in again.")
    if check_csrf:
        settings = request.app.state.auth_settings
        origin = request.headers.get("origin", "")
        csrf = request.cookies.get(CSRF_COOKIE, "")
        if origin != settings.app_origin or not csrf or not hmac.compare_digest(_hash(csrf), row["csrf_token_hash"]):
            raise HTTPException(status_code=403, detail="Request verification failed. Refresh the page and try again.")
    return dict(row), token


def require_authenticated(request: Request) -> dict:
    user, _ = _read_session(request, check_csrf=request.method.upper() not in {"GET", "HEAD", "OPTIONS"})
    return user


def _no_store(response: Response) -> Response:
    response.headers["Cache-Control"] = "no-store, private"
    return response


@router.get("/google/start")
async def google_start(request: Request, returnTo: str | None = None):
    settings = request.app.state.auth_settings
    oauth = request.app.state.google_oauth
    if oauth is None:
        raise HTTPException(status_code=503, detail="Google sign-in is not configured.")
    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    safe_return = _safe_return_to(returnTo)
    _create_oauth_transaction(request, state, safe_return, "google")
    try:
        client = oauth.create_client("google")
        response = await client.authorize_redirect(
            request,
            settings.google_redirect_uri,
            state=state,
            nonce=nonce,
        )
    except Exception:
        with transaction(request.app.state.db_path) as connection:
            connection.execute("DELETE FROM oauth_transactions WHERE state_hash=?", (_hash(state),))
        raise HTTPException(status_code=503, detail="Unable to start Google sign-in.") from None
    return _no_store(response)


@router.get("/google/callback")
async def google_callback(request: Request):
    settings = request.app.state.auth_settings
    oauth = request.app.state.google_oauth
    state = request.query_params.get("state", "")
    if not state or oauth is None:
        raise HTTPException(status_code=400, detail="Google sign-in could not be verified.")
    try:
        client = oauth.create_client("google")
        token = await client.authorize_access_token(request)
        userinfo = token.get("userinfo")
        if userinfo is None or not isinstance(userinfo.get("sub"), str) or not userinfo["sub"]:
            raise ValueError("Verified identity has no subject.")
        return_to = _consume_oauth_transaction(request, state, "google")
        if return_to is None:
            raise ValueError("OAuth transaction is missing, expired, or already used.")
        user = _upsert_user(
            request,
            provider="google",
            subject=userinfo["sub"],
            email=userinfo.get("email") if isinstance(userinfo.get("email"), str) else None,
            email_verified=bool(userinfo.get("email_verified", False)),
            name=userinfo.get("name") if isinstance(userinfo.get("name"), str) else None,
            picture_url=userinfo.get("picture") if isinstance(userinfo.get("picture"), str) else None,
        )
        token_cookie, csrf_cookie = _new_session(request, user["id"], request.cookies.get(SESSION_COOKIE))
        request.session.clear()
        result = JSONResponse({"returnTo": return_to})
        _set_auth_cookies(result, token_cookie, csrf_cookie, settings)
        return _no_store(result)
    except HTTPException:
        raise
    except Exception:
        if state:
            with transaction(request.app.state.db_path) as connection:
                connection.execute("DELETE FROM oauth_transactions WHERE state_hash=?", (_hash(state),))
        request.session.clear()
        raise HTTPException(status_code=401, detail="Google sign-in failed. Please try again.") from None


@router.get("/me")
def read_current_user(request: Request):
    user, _ = _read_session(request, check_csrf=False)
    return _no_store(
        JSONResponse(
            {"id": user["id"], "identityProvider": user["identity_provider"], "name": user["name"], "email": user["email"], "emailVerified": bool(user["email_verified"]), "picture": user["picture_url"]}
        )
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, user: dict = Depends(require_authenticated)):
    token = request.cookies.get(SESSION_COOKIE, "")
    with transaction(request.app.state.db_path) as connection:
        connection.execute("DELETE FROM sessions WHERE token_hash=?", (_hash(token),))
    output = Response(status_code=status.HTTP_204_NO_CONTENT)
    _clear_auth_cookies(output, request.app.state.auth_settings)
    return _no_store(output)


@router.delete("/account", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(request: Request, user: dict = Depends(require_authenticated)):
    """Permanently remove this LLooM account and its application data."""
    with transaction(request.app.state.db_path, immediate=True) as connection:
        if not user_exists(connection, user["id"]):
            raise HTTPException(status_code=401, detail="Your session has expired. Sign in again.")
        if user_has_active_work(connection, user["id"]):
            raise HTTPException(
                status_code=409,
                detail="An analysis is pending or running. Wait for it to finish or cancel it before deleting your account.",
            )
        delete_user_records(connection, user["id"])
    output = Response(status_code=status.HTTP_204_NO_CONTENT)
    _clear_auth_cookies(output, request.app.state.auth_settings)
    return _no_store(output)


@router.get("/development/start")
def development_auth_start(request: Request, returnTo: str | None = None):
    settings = request.app.state.auth_settings
    if settings.app_env != "development" or not settings.dev_auth_bypass:
        raise HTTPException(status_code=404, detail="Not found.")
    state = secrets.token_urlsafe(32)
    request.session["development_login_state"] = state
    return_to = _safe_return_to(returnTo)
    _create_oauth_transaction(request, state, return_to, "development")
    return _no_store(JSONResponse({"state": state, "returnTo": return_to}))


@router.post("/development/session")
def create_development_session(request: Request, state: str = Body(embed=True)):
    settings = request.app.state.auth_settings
    if settings.app_env != "development" or not settings.dev_auth_bypass:
        raise HTTPException(status_code=404, detail="Not found.")
    if request.headers.get("origin", "") != settings.app_origin:
        raise HTTPException(status_code=403, detail="Request verification failed.")
    cookie_state = request.session.pop("development_login_state", "")
    if not cookie_state or not hmac.compare_digest(cookie_state, state):
        raise HTTPException(status_code=403, detail="Development sign-in could not be verified.")
    return_to = _consume_oauth_transaction(request, state, "development")
    if return_to is None:
        raise HTTPException(status_code=403, detail="Development sign-in expired or was already used.")
    user = _upsert_user(
        request,
        provider="development",
        subject="local-development-user",
        email="developer@localhost",
        email_verified=True,
        name="Local Developer",
        picture_url=None,
    )
    token_cookie, csrf_cookie = _new_session(request, user["id"], request.cookies.get(SESSION_COOKIE))
    output = JSONResponse({"returnTo": return_to})
    _set_auth_cookies(output, token_cookie, csrf_cookie, settings)
    request.session.clear()
    return _no_store(output)
