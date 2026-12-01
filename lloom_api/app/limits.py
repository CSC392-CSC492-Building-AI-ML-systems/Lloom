"""Validated, configurable resource and admission limits for the web API."""

from __future__ import annotations

import os
import threading
import time
from collections import OrderedDict, deque
from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request


def _integer(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.getenv(name)
    try:
        value = default if raw is None or not raw.strip() else int(raw)
    except ValueError as error:
        raise RuntimeError(f"{name} must be a whole number.") from error
    if value < minimum:
        raise RuntimeError(f"{name} must be at least {minimum}.")
    return value


@dataclass(frozen=True)
class ResourceLimits:
    upload_file_bytes: int = 8 * 1024 * 1024
    request_body_bytes: int = 20 * 1024 * 1024
    upload_files: int = 5
    dataset_rows: int = 10_000
    dataset_columns: int = 50
    document_chars: int = 8_000
    dataset_text_bytes: int = 32 * 1024 * 1024
    target_concepts_min: int = 1
    target_concepts_max: int = 20
    seed_phrase_chars: int = 500
    name_chars: int = 120
    rate_limit_keys: int = 10_000
    concurrent_uploads: int = 1
    concurrent_drafts: int = 1

    @classmethod
    def from_env(cls) -> "ResourceLimits":
        result = cls(
            upload_file_bytes=_integer("LLOOM_MAX_UPLOAD_FILE_BYTES", 8 * 1024 * 1024),
            request_body_bytes=_integer("LLOOM_MAX_REQUEST_BODY_BYTES", 20 * 1024 * 1024),
            upload_files=_integer("LLOOM_MAX_UPLOAD_FILES", 5),
            dataset_rows=_integer("LLOOM_MAX_DATASET_ROWS", 10_000),
            dataset_columns=_integer("LLOOM_MAX_DATASET_COLUMNS", 50),
            document_chars=_integer("LLOOM_MAX_DOCUMENT_CHARS", 8_000),
            dataset_text_bytes=_integer("LLOOM_MAX_DATASET_TEXT_BYTES", 32 * 1024 * 1024),
            target_concepts_min=_integer("LLOOM_MIN_TARGET_CONCEPTS", 1),
            target_concepts_max=_integer("LLOOM_MAX_TARGET_CONCEPTS", 20),
            seed_phrase_chars=_integer("LLOOM_MAX_SEED_PHRASE_CHARS", 500),
            name_chars=_integer("LLOOM_MAX_NAME_CHARS", 120),
            rate_limit_keys=_integer("LLOOM_MAX_RATE_LIMIT_KEYS", 10_000, minimum=16),
            concurrent_uploads=_integer("LLOOM_MAX_CONCURRENT_UPLOADS", 1),
            concurrent_drafts=_integer("LLOOM_MAX_CONCURRENT_DRAFTS", 1),
        )
        if result.upload_file_bytes > result.request_body_bytes:
            raise RuntimeError("LLOOM_MAX_UPLOAD_FILE_BYTES cannot exceed LLOOM_MAX_REQUEST_BODY_BYTES.")
        if result.target_concepts_min > result.target_concepts_max:
            raise RuntimeError("LLOOM_MIN_TARGET_CONCEPTS cannot exceed LLOOM_MAX_TARGET_CONCEPTS.")
        return result

    def public(self) -> dict[str, int]:
        return {
            "uploadFileBytes": self.upload_file_bytes,
            "requestBodyBytes": self.request_body_bytes,
            "uploadFiles": self.upload_files,
            "datasetRows": self.dataset_rows,
            "datasetColumns": self.dataset_columns,
            "documentChars": self.document_chars,
            "datasetTextBytes": self.dataset_text_bytes,
            "targetConceptsMin": self.target_concepts_min,
            "targetConceptsMax": self.target_concepts_max,
            "seedPhraseChars": self.seed_phrase_chars,
            "nameChars": self.name_chars,
        }


@dataclass(frozen=True)
class RateRule:
    window_seconds: int
    user_requests: int
    global_requests: int


RATE_RULES = {
    "draft": RateRule(60, 5, 30),
    "start": RateRule(600, 3, 12),
    "model_test": RateRule(600, 3, 30),
    "upload": RateRule(60, 5, 30),
}


def rate_rules_from_env() -> dict[str, RateRule]:
    settings = {}
    for name, defaults in RATE_RULES.items():
        prefix = f"LLOOM_{name.upper()}"
        settings[name] = RateRule(
            _integer(f"{prefix}_RATE_WINDOW_SECONDS", defaults.window_seconds),
            _integer(f"{prefix}_USER_RATE_LIMIT", defaults.user_requests),
            _integer(f"{prefix}_GLOBAL_RATE_LIMIT", defaults.global_requests),
        )
    return settings


class SlidingWindowLimiter:
    """Thread-safe and bounded limiter for the app's single API process."""

    def __init__(self, rules: dict[str, RateRule], max_keys: int) -> None:
        self.rules = rules
        self.max_keys = max_keys
        self._events: OrderedDict[tuple[str, str], deque[float]] = OrderedDict()
        self._lock = threading.Lock()

    def check(self, action: str, user_id: str) -> int | None:
        rule = self.rules[action]
        now = time.monotonic()
        keys = (("*", rule.global_requests), (user_id, rule.user_requests))
        with self._lock:
            for key_user, maximum in keys:
                key = (action, key_user)
                events = self._events.get(key)
                if events is not None:
                    while events and now - events[0] >= rule.window_seconds:
                        events.popleft()
                    if len(events) >= maximum:
                        return max(1, int(rule.window_seconds - (now - events[0])))
            missing = [
                (action, key_user)
                for key_user, _ in keys
                if (action, key_user) not in self._events
            ]
            if len(self._events) + len(missing) > self.max_keys:
                for existing_key, events in list(self._events.items()):
                    existing_rule = self.rules[existing_key[0]]
                    if not events or now - events[-1] >= existing_rule.window_seconds:
                        del self._events[existing_key]
                missing = [key for key in missing if key not in self._events]
                if len(self._events) + len(missing) > self.max_keys:
                    return 1
            for key_user, _ in keys:
                key = (action, key_user)
                events = self._events.get(key)
                if events is None:
                    events = deque()
                    self._events[key] = events
                else:
                    self._events.move_to_end(key)
                events.append(now)
        return None


def rate_limited(action: str):
    from app.auth import require_authenticated

    def dependency(request: Request, user: dict = Depends(require_authenticated)) -> None:
        wait = request.app.state.rate_limiter.check(action, user["id"])
        if wait is not None:
            raise HTTPException(
                status_code=429,
                detail="Too many requests. Please wait before trying again.",
                headers={"Retry-After": str(wait)},
            )

    return dependency


class BodyLimitExceeded(Exception):
    pass


class RequestBodyLimitMiddleware:
    """Reject oversized known and streamed request bodies before route parsing."""

    def __init__(self, app, limit: int) -> None:
        self.app = app
        self.limit = limit
        mib = limit / (1024 * 1024)
        self.detail = f"Request body exceeds the configured {mib:g} MiB limit. Reduce the upload size and try again."

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope.get("method") in {"GET", "HEAD", "OPTIONS"}:
            return await self.app(scope, receive, send)
        headers = {key.lower(): value for key, value in scope.get("headers", [])}
        raw_length = headers.get(b"content-length", b"")
        if raw_length.isdigit() and int(raw_length) > self.limit:
            return await self._reject(scope, receive, send)
        count = 0

        async def limited_receive():
            nonlocal count
            message = await receive()
            if message["type"] == "http.request":
                count += len(message.get("body", b""))
                if count > self.limit:
                    raise BodyLimitExceeded()
            return message

        started = False

        async def tracked_send(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except BodyLimitExceeded:
            if not started:
                await self._reject(scope, receive, send)

    async def _reject(self, scope, receive, send):
        import json

        body = json.dumps({"detail": self.detail}, separators=(",", ":")).encode()
        await send({"type": "http.response.start", "status": 413, "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()), (b"cache-control", b"no-store, private")]})
        await send({"type": "http.response.body", "body": body})
