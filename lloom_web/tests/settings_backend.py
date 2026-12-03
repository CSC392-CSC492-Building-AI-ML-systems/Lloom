"""Isolated real FastAPI app with offline provider calls for browser verification.

Run with the backend virtualenv: python tests/settings_backend.py [--developer|--environment]
Never loads .env or opens the development database. Ctrl+C removes its temporary DB.
"""
import os
import sys
import argparse
import base64
import secrets
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import httpx
import uvicorn
from openai.resources.chat.completions import AsyncCompletions

# LLooM's notebook progress output contains Unicode, including on Windows pipes.
sys.stdout.reconfigure(encoding="utf-8")
sys.stderr.reconfigure(encoding="utf-8")

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lloom_api"))


def blocked(*args, **kwargs):
    raise AssertionError("External provider requests are disabled")


async def blocked_async(*args, **kwargs):
    blocked()


async def completion(resource, **kwargs):
    # A successful probe must receive the exact expected dummy credential, not
    # merely a nonempty value. Never log or include a credential in the failure.
    expected = "dummy-developer" if args.developer else "dummy-environment" if args.environment else "dummy-only"
    if resource._client.api_key != expected:
        raise AssertionError("The provider did not receive the expected dummy credential")
    return SimpleNamespace(choices=[])


parser = argparse.ArgumentParser()
parser.add_argument("--developer", action="store_true")
parser.add_argument("--environment", action="store_true")
parser.add_argument("--database", type=Path)
parser.add_argument("--drafts", action="store_true")
parser.add_argument("--execution", action="store_true")
parser.add_argument("--results", action="store_true")
parser.add_argument("--port", type=int, default=8001)
args = parser.parse_args()
if args.results:
    args.execution = True

if args.drafts or args.execution:
    # Estimates use real library logic and cached tokenizers, never a provider.
    # Provision public tokenizer data separately; test runs never download it.
    import nltk
    import requests
    import socket
    os.environ.setdefault("TIKTOKEN_CACHE_DIR", str(Path(__file__).resolve().parents[2] / ".playwright-mcp/b4-token-cache"))
    nltk.download = blocked
    requests.Session.send = blocked
    socket.create_connection = blocked

for name in list(os.environ):
    if name.startswith(("LLM_", "OPENAI_")) and name != "LLM_DEV_AUTH_BYPASS":
        del os.environ[name]
# Always isolate model credential encryption from developer/production keys.
# The restart browser test supplies one test-only key to both child processes.
os.environ["MODEL_CREDENTIAL_ENCRYPTION_KEY"] = os.environ.get(
    "LLOOM_TEST_MODEL_CREDENTIAL_ENCRYPTION_KEY",
    base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("="),
)
if args.developer:
    os.environ.update(LLM_BASE_URL="http://localhost:9999/v1/", LLM_API_KEY="dummy-developer",
                      LLM_MODEL="gpt-4o-mini", LLM_EMBED_MODEL="text-embedding-3-large")
elif args.environment:
    os.environ["OPENAI_API_KEY"] = "dummy-environment"
AsyncCompletions.create = completion
for transport in [httpx]:
    transport.HTTPTransport.handle_request = blocked
    transport.AsyncHTTPTransport.handle_async_request = blocked_async
try:
    import httpx2
    httpx2.HTTPTransport.handle_request = blocked
    httpx2.AsyncHTTPTransport.handle_async_request = blocked_async
except ImportError:
    pass

with TemporaryDirectory(prefix="lloom-settings-browser-") as directory:
    database = args.database.resolve() if args.database else Path(directory) / "isolated.db"
    # Restart tests supply a database in a test-owned temporary directory only.
    if args.database and not database.parent.name.startswith("lloom-settings-browser-"):
        raise ValueError("Use a dedicated lloom-settings-browser-* temporary directory")
    os.environ["LLOOM_DB_PATH"] = str(database)
    from app.main import create_app
    app = create_app()
    if args.execution:
        from execution_backend import install_execution
        install_execution(app, str(database))
    if args.results:
        from results_backend import install_results
        install_results(app, str(database))
    if args.drafts:
        from typing import Literal
        from fastapi import HTTPException
        from fastapi.responses import JSONResponse
        from app.db import get_run, transaction, update_run_status, update_run_state
        from app.jobs import now
        app.state.fail_project_reads = False

        @app.middleware("http")
        async def controlled_read_failure(request, call_next):
            if app.state.fail_project_reads and request.method == "GET" and request.url.path.startswith("/projects/"):
                return JSONResponse({"detail": "Controlled read failure"}, status_code=503)
            return await call_next(request)

        @app.post("/__test__/availability")
        def set_availability(fail: bool):
            app.state.fail_project_reads = fail
            return {"ok": True}

        # State fixtures exist only in this isolated helper, never application code.
        @app.post("/__test__/runs/{run_id}/state")
        def seed_run_state(run_id: str, status: Literal["Draft", "Running"] = "Draft", cost: Literal["unchanged", "zero", "unavailable"] = "unchanged"):
            with transaction(str(database)) as connection:
                run = get_run(connection, run_id)
                if run is None:
                    raise HTTPException(404, "Run not found")
                update_run_status(connection, run_id=run_id, status=status, previous_status=run["status"], updated_at=now())
                if cost != "unchanged":
                    estimate = {"available": cost == "zero", "total": 0, "steps": {}}
                    update_run_state(connection, run_id=run_id, generation_estimate=estimate, score_estimate=estimate,
                                     session_pickle=None, cost_so_far=None, elapsed_seconds=None, updated_at=now())
            return {"ok": True}
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=args.port))

    @app.post("/__test__/shutdown")
    def shutdown():
        # Graceful teardown runs gate release, worker cleanup and TemporaryDirectory.
        server.should_exit = True
        return {"ok": True}

    server.run()
