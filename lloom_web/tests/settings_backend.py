"""Isolated real FastAPI app with offline provider calls for browser verification.

Run with the backend virtualenv: python tests/settings_backend.py [--developer|--environment]
Never loads .env or opens the development database. Ctrl+C removes its temporary DB.
"""
import os
import sys
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import httpx
import uvicorn
from openai.resources.chat.completions import AsyncCompletions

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
args = parser.parse_args()

for name in list(os.environ):
    if name.startswith(("LLM_", "OPENAI_")):
        del os.environ[name]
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
    uvicorn.run(create_app(), host="127.0.0.1", port=8001)
