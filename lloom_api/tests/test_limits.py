import asyncio
from dataclasses import replace
from io import BytesIO

import pytest
import pandas as pd
from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient
from starlette.datastructures import UploadFile

from app.limits import (
    RequestBodyLimitMiddleware,
    ResourceLimits,
    RateRule,
    SlidingWindowLimiter,
    rate_limited,
)
from app.auth import require_authenticated
from app.main import create_app
from app.projects import parse_dataset
from app.runs import RunRequest, target_concepts, validate_analysis_text


CONFIG_KEYS = (
    "LLOOM_MAX_UPLOAD_FILE_BYTES",
    "LLOOM_MAX_REQUEST_BODY_BYTES",
    "LLOOM_MAX_UPLOAD_FILES",
    "LLOOM_MAX_DATASET_ROWS",
    "LLOOM_MAX_DATASET_COLUMNS",
    "LLOOM_MAX_DOCUMENT_CHARS",
    "LLOOM_MAX_DATASET_TEXT_BYTES",
    "LLOOM_MIN_TARGET_CONCEPTS",
    "LLOOM_MAX_TARGET_CONCEPTS",
    "LLOOM_MAX_SEED_PHRASE_CHARS",
    "LLOOM_MAX_NAME_CHARS",
    "LLOOM_MAX_RATE_LIMIT_KEYS",
    "LLOOM_MAX_CONCURRENT_UPLOADS",
    "LLOOM_MAX_CONCURRENT_DRAFTS",
)


def test_resource_limit_defaults_and_public_values(monkeypatch):
    for key in CONFIG_KEYS:
        monkeypatch.delenv(key, raising=False)
    limits = ResourceLimits.from_env()
    assert limits.upload_file_bytes == 8 * 1024 * 1024
    assert limits.request_body_bytes == 20 * 1024 * 1024
    assert limits.upload_files == 5
    assert limits.dataset_rows == 10_000
    assert limits.dataset_columns == 50
    assert limits.document_chars == 8_000
    assert limits.dataset_text_bytes == 32 * 1024 * 1024
    assert limits.target_concepts_min == 1
    assert limits.target_concepts_max == 20
    assert limits.seed_phrase_chars == 500
    assert limits.name_chars == 120
    assert limits.public()["requestBodyBytes"] == limits.request_body_bytes


@pytest.mark.parametrize(
    "key,value",
    [
        ("LLOOM_MAX_UPLOAD_FILE_BYTES", "not-a-number"),
        ("LLOOM_MAX_DATASET_ROWS", "0"),
        ("LLOOM_MAX_RATE_LIMIT_KEYS", "1"),
    ],
)
def test_invalid_resource_configuration_fails_closed(monkeypatch, key, value):
    for name in CONFIG_KEYS:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv(key, value)
    with pytest.raises(RuntimeError):
        ResourceLimits.from_env()


def test_contradictory_resource_configuration_fails_closed(monkeypatch):
    for key in CONFIG_KEYS:
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("LLOOM_MAX_UPLOAD_FILE_BYTES", "32")
    monkeypatch.setenv("LLOOM_MAX_REQUEST_BODY_BYTES", "16")
    with pytest.raises(RuntimeError, match="cannot exceed"):
        ResourceLimits.from_env()


def test_target_concepts_are_bounded():
    assert target_concepts("1") == 1
    assert target_concepts("20") == 20
    assert target_concepts("21") is None
    assert target_concepts("0") is None


def test_selected_analysis_text_limits_reject_without_truncation():
    limits = replace(ResourceLimits(), document_chars=4, dataset_text_bytes=6)
    config = RunRequest(datasetId="d", textColumn="text", documentIdColumn="", targetConcepts=1,
                        seedPhrase="", synthesisRounds=1, automaticReview=False)
    errors = validate_analysis_text(config, pd.DataFrame({"text": ["okay", "toolong"]}), limits)
    assert "textColumn" in errors
    assert "does not truncate" in errors["textColumn"]
    errors = validate_analysis_text(config, pd.DataFrame({"text": ["four", "abc"]}), limits)
    assert "textColumn" in errors
    assert "analysis text limit" in errors["textColumn"]


def test_upload_parser_enforces_byte_and_shape_limits():
    limits = replace(ResourceLimits(), upload_file_bytes=32, request_body_bytes=64,
                     dataset_rows=1, dataset_columns=2)

    async def parse(content, filename="data.csv"):
        upload = UploadFile(filename=filename, file=BytesIO(content))
        return await parse_dataset(upload, limits)

    with pytest.raises(HTTPException) as oversized:
        asyncio.run(parse(b"x" * 33))
    assert oversized.value.status_code == 413
    with pytest.raises(HTTPException) as too_many_rows:
        asyncio.run(parse(b"text\nfirst\nsecond\n"))
    assert too_many_rows.value.status_code == 422
    assert "data.csv exceeds the 1 row limit" in too_many_rows.value.detail
    assert "Split or reduce the dataset." in too_many_rows.value.detail
    with pytest.raises(HTTPException) as too_many_columns:
        asyncio.run(parse(b"text,source,other\nfirst,a,b\n", "wide.csv"))
    assert too_many_columns.value.status_code == 422


def test_limiter_isolates_users_and_enforces_global_ceiling():
    limiter = SlidingWindowLimiter({"upload": RateRule(60, 2, 10)}, max_keys=20)
    assert limiter.check("upload", "user-a") is None
    assert limiter.check("upload", "user-b") is None
    assert limiter.check("upload", "user-a") is None
    assert limiter.check("upload", "user-a") is not None
    # A user's exhausted window does not prevent a different user from using
    # the remaining global allowance.
    assert limiter.check("upload", "user-c") is None
    global_limiter = SlidingWindowLimiter({"upload": RateRule(60, 10, 3)}, max_keys=20)
    assert global_limiter.check("upload", "user-a") is None
    assert global_limiter.check("upload", "user-b") is None
    assert global_limiter.check("upload", "user-c") is None
    assert global_limiter.check("upload", "user-d") is not None


def test_limiter_storage_is_bounded():
    limiter = SlidingWindowLimiter({"draft": RateRule(60, 2, 100)}, max_keys=4)
    for index in range(20):
        limiter.check("draft", f"user-{index}")
    assert len(limiter._events) <= 4


def test_rate_limit_dependency_returns_429_retry_after_and_isolates_users():
    app = FastAPI()
    app.state.rate_limiter = SlidingWindowLimiter({"draft": RateRule(60, 1, 10)}, max_keys=20)
    current_user = {"id": "user-a"}
    app.dependency_overrides[require_authenticated] = lambda: current_user

    @app.post("/draft", dependencies=[Depends(rate_limited("draft"))])
    def draft():
        return {"created": True}

    with TestClient(app) as client:
        assert client.post("/draft").status_code == 200
        limited = client.post("/draft")
        assert limited.status_code == 429
        assert limited.headers["retry-after"]
        current_user["id"] = "user-b"
        assert client.post("/draft").status_code == 200


def test_application_body_limit_rejects_content_length_before_auth(monkeypatch, tmp_path):
    monkeypatch.setenv("LLOOM_DB_PATH", str(tmp_path / "request-limit.db"))
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("APP_ORIGIN", "http://localhost:3000")
    monkeypatch.setenv("LLM_DEV_AUTH_BYPASS", "false")
    monkeypatch.setenv("SESSION_COOKIE_SECURE", "false")
    monkeypatch.setenv("LLOOM_MAX_REQUEST_BODY_BYTES", "16")
    monkeypatch.setenv("LLOOM_MAX_UPLOAD_FILE_BYTES", "8")
    with TestClient(create_app()) as client:
        response = client.post("/settings/models", content=b"x" * 17)
    assert response.status_code == 413
    assert "17" not in response.text


def test_streamed_body_limit_without_content_length_returns_413():
    async def app(scope, receive, send):
        while True:
            message = await receive()
            if message["type"] == "http.request" and not message.get("more_body"):
                break
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    middleware = RequestBodyLimitMiddleware(app, limit=4)
    chunks = iter(
        [
            {"type": "http.request", "body": b"abc", "more_body": True},
            {"type": "http.request", "body": b"def", "more_body": False},
        ]
    )
    sent = []

    async def send(message):
        sent.append(message)

    asyncio.run(
        middleware(
            {"type": "http", "method": "POST", "headers": [], "path": "/upload"},
            lambda: _next(chunks),
            send,
        )
    )
    assert sent[0]["status"] == 413
    assert b"limit" in sent[1]["body"]


async def _next(chunks):
    return next(chunks)
