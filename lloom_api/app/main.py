import os
import threading
from collections.abc import Callable
from functools import partial
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.responses import JSONResponse
from text_lloom.errors import quiet_provider_logs, safe_errors, safe_message
from app.db import (
    fail_interrupted_jobs,
    get_job,
    get_owned_job,
    get_owned_run,
    get_latest_job,
    initialize_database,
    transaction,
)
from app.jobs import JobManager, cancel_job, job_response, now
from app.auth import (
    configure_auth,
    require_authenticated,
    router as auth_router,
    settings_from_env,
    validate_auth_settings,
)
from app.settings import configured_models, close_models, router as settings_router
from app.credentials import encryption_key
from app.limits import (
    BodyLimitExceeded,
    RequestBodyLimitMiddleware,
    ResourceLimits,
    SlidingWindowLimiter,
    rate_rules_from_env,
)
# lloom_api/lloom.db, independent of the current directory
DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "lloom.db"

# The Next.js dev server in lloom_web/
FRONTEND_ORIGINS = ["http://localhost:3000"]


# Still callable without arguments; app instances bind their own database path.
def get_models(db_path: str | None = None) -> dict:
    # Compatibility helper for unauthenticated internal callers deliberately has
    # no server-credential fallback. API routes/workers use the user-bound factory.
    return configured_models(db_path or os.environ.get("LLOOM_DB_PATH", str(DEFAULT_DB_PATH)),
                             {"id": "", "identity_provider": "google"})


_default_get_models = get_models


# get_models is a parameter so tests (and later B7) can hand in fake models
def create_app(get_models: Callable[[], dict] = get_models, auth_settings=None) -> FastAPI:
    app = FastAPI(title="LLooM API")
    app.state.resource_limits = ResourceLimits.from_env()
    app.state.rate_limiter = SlidingWindowLimiter(
        rate_rules_from_env(), app.state.resource_limits.rate_limit_keys
    )
    app.state.upload_semaphore = threading.BoundedSemaphore(
        app.state.resource_limits.concurrent_uploads
    )
    app.state.draft_semaphore = threading.BoundedSemaphore(
        app.state.resource_limits.concurrent_drafts
    )
    configure_auth(app, auth_settings or settings_from_env())

    @app.middleware("http")
    async def safe_request_errors(request, call_next):
        # Catch unexpected execution/session failures before ASGI traceback logging.
        # FastAPI still handles normal HTTP/validation errors with their contracts.
        with quiet_provider_logs():
            try:
                response = await call_next(request)
                response.headers["Cache-Control"] = "no-store, private"
                return response
            except BodyLimitExceeded:
                limit = app.state.resource_limits.request_body_bytes
                mib = limit / (1024 * 1024)
                return JSONResponse(
                    status_code=413,
                    content={"detail": f"Request body exceeds the configured {mib:g} MiB limit. Reduce the upload size and try again."},
                    headers={"Cache-Control": "no-store, private"},
                )
            except Exception as error:
                return JSONResponse(
                    status_code=500,
                    content={"detail": safe_message(error)},
                    headers={"Cache-Control": "no-store, private"},
                )

    # Project and dataset upload routes
    from app.projects import router as projects_router
    from app.results import router as results_router

    app.include_router(auth_router)
    app.include_router(projects_router, dependencies=[Depends(require_authenticated)])
    app.include_router(settings_router, dependencies=[Depends(require_authenticated)])

    # Draft run routes
    from app.runs import router as runs_router

    app.include_router(runs_router, dependencies=[Depends(require_authenticated)])
    app.include_router(results_router, dependencies=[Depends(require_authenticated)])
    app.add_middleware(
        CORSMiddleware,
        allow_origins=FRONTEND_ORIGINS,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(
        RequestBodyLimitMiddleware,
        limit=app.state.resource_limits.request_body_bytes,
    )

    app.state.db_path = os.environ.get("LLOOM_DB_PATH", str(DEFAULT_DB_PATH))
    app.state.owns_models = get_models is _default_get_models
    app.state.get_models = partial(get_models, app.state.db_path) if app.state.owns_models else get_models
    if app.state.owns_models:
        app.state.get_models_for_user = lambda user, config=None: configured_models(
            app.state.db_path, user, app.state.auth_settings, config)
    else:
        app.state.get_models_for_user = lambda user, config=None: app.state.get_models()
    # On app.state so routes can reach it later (B7 calls submit)
    app.state.job_manager = JobManager(
        app.state.db_path, app.state.get_models_for_user,
        close_models=close_models if app.state.owns_models else None,
    )

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, error):
        if request.url.path.rstrip("/") in {"/settings/models", "/settings/models/test"}:
            # SecretStr does not protect invalid input in FastAPI's error payload.
            return JSONResponse(status_code=422, content={"detail": "Invalid model settings. Use provider openai, a registered chat model and a string apiKey."})
        return await request_validation_exception_handler(request, error)

    @app.on_event("startup")
    def create_database():
        validate_auth_settings(app.state.auth_settings)
        if app.state.auth_settings.app_env == "production" and encryption_key() is None:
            raise RuntimeError("MODEL_CREDENTIAL_ENCRYPTION_KEY is required in production.")
        with safe_errors():
            initialize_database(app.state.db_path)
        # No worker exists yet, so any job still Pending or Running was cut off
        # by the last shutdown or crash and can never finish
        with safe_errors():
            with transaction(app.state.db_path) as connection:
                fail_interrupted_jobs(connection, updated_at=now())

    @app.on_event("shutdown")
    def stop_jobs():
        with safe_errors():
            app.state.job_manager.shutdown()

    @app.get("/health")
    def health():
        return {"status": "ok"}

    @app.get("/limits")
    def public_resource_limits():
        return app.state.resource_limits.public()

    @app.get("/ready")
    def ready():
        # Readiness includes a real SQLite open/query. Liveness stays independent.
        try:
            with transaction(app.state.db_path) as connection:
                connection.execute("SELECT 1").fetchone()
        except Exception:
            raise HTTPException(status_code=503, detail="Database unavailable") from None
        return {"status": "ready"}

    # Each route opens its own short transaction. It commits when the with block ends,
    # which is before the route returns, so the client never sees the old state.
    # An error raised inside the block (like the 404 below) rolls it back.
    @app.post("/runs/{run_id}/cancel")
    def cancel_run(run_id: str, user: dict = Depends(require_authenticated)):
        # Take the same SQLite write lock as run deletion before reading the run
        # and latest job, so a stale cancellation can't write against a deleted run.
        with transaction(app.state.db_path, immediate=True) as connection:
            run = get_owned_run(connection, run_id, user["id"])
            if run is None:
                raise HTTPException(status_code=404, detail="Run not found.")
            job = get_latest_job(connection, run_id)
            if job is None:
                raise HTTPException(status_code=404, detail="That run has no job")
            if not cancel_job(connection, job["id"]):
                raise HTTPException(status_code=409, detail="That run has no job to cancel")
            job = get_job(connection, job["id"])
        return job_response(job)

    @app.get("/jobs/{job_id}")
    def read_job(job_id: str, user: dict = Depends(require_authenticated)):
        with transaction(app.state.db_path) as connection:
            job = get_owned_job(connection, job_id, user["id"])
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found")
        return job_response(job)

    return app


app = create_app()
