"""Trusted failure diagnostics. Provider messages and payloads are never diagnostics."""
import inspect
import logging
from contextlib import contextmanager
from contextvars import ContextVar
from functools import wraps
from threading import RLock
from openai import APIConnectionError, APIResponseValidationError, APIStatusError, APITimeoutError

MESSAGES = {
    "authentication": "Authentication failed. Check the API key and account permissions.",
    "rate_limit": "The provider rejected the request due to rate or quota limits. Try again later.",
    "connection": "Unable to connect to the provider. Check the endpoint and network.",
    "timeout": "The provider request timed out. Check the provider before retrying.",
    "unavailable": "The model or API endpoint is unavailable. Check the configured model.",
    "response": "The provider returned an invalid response. Check provider compatibility before retrying.",
    "configuration": "Unable to construct models. Check model configuration and metadata.",
    "unexpected": "Execution failed. Check model settings and backend configuration before retrying.",
    "no_concepts": "No concepts were generated. Try again, or change the seed or the dataset.",
    "scores_failed": "Most scores failed, so the results would be unreliable. Check the model settings and try again.",
}


class ExecutionCancelled(Exception):
    """Cooperative control flow, never a provider failure diagnostic."""


class SafeExecutionError(RuntimeError):
    def __init__(self, category="unexpected", retryable=False):
        self.category = category if category in MESSAGES else "unexpected"
        self.retryable = retryable
        super().__init__(MESSAGES[self.category])


def failure_category(error):
    # Inspect types/status only, never str(error), response bodies or request URLs.
    if isinstance(error, SafeExecutionError):
        return error.category
    if isinstance(error, (TimeoutError, APITimeoutError)):
        return "timeout"
    if isinstance(error, (ConnectionError, APIConnectionError)):
        return "connection"
    if isinstance(error, APIResponseValidationError):
        return "response"
    if isinstance(error, APIStatusError):
        return {401: "authentication", 403: "authentication", 429: "rate_limit",
                404: "unavailable", 408: "timeout"}.get(error.status_code, "unexpected")
    return "unexpected"


def safe_message(error):
    return MESSAGES[failure_category(error)]


def stored_error(error):
    """Allowlist even historical database values; do not rewrite stored records."""
    if error is None:
        return None
    trusted = (*MESSAGES.values(), "Server restarted", "No model configured", "400: No model configured")
    return error if isinstance(error, str) and error in trusted else MESSAGES["unexpected"]


_protected = ContextVar("provider_diagnostics_protected", default=False)
_filter_lock = RLock()


class ProviderLogFilter(logging.Filter):
    def filter(self, record):
        return not (_protected.get() and record.name.split(".")[0] in {"openai", "httpx", "httpx2", "httpcore"})


_provider_filter = ProviderLogFilter()


@contextmanager
def quiet_provider_logs():
    # Filters remain installed but are inactive outside this context. Removing them
    # on exit would leave overlapping calls unprotected. No logger levels change.
    with _filter_lock:
        names = {"openai", "openai._base_client", "openai._client", "httpx", "httpx2", "httpcore"}
        names.update(name for name in list(logging.Logger.manager.loggerDict)
                     if name.split(".")[0] in {"openai", "httpx", "httpx2", "httpcore"})
        loggers = [logging.getLogger(name) for name in names]
        handlers = set(logging.getLogger().handlers)
        for logger in loggers:
            logger.addFilter(_provider_filter)
            handlers.update(logger.handlers)
        for handler in handlers:
            handler.addFilter(_provider_filter)
    token = _protected.set(True)
    try:
        yield
    finally:
        _protected.reset(token)


def provider_diagnostics(fn):
    """Scope SDK/transport logging for synchronous and asynchronous library calls."""
    if inspect.iscoroutinefunction(fn):
        @wraps(fn)
        async def asynchronous(*args, **kwargs):
            with quiet_provider_logs():
                return await fn(*args, **kwargs)
        return asynchronous

    @wraps(fn)
    def synchronous(*args, **kwargs):
        with quiet_provider_logs():
            return fn(*args, **kwargs)
    return synchronous


def provider_errors(fn):
    # Keep the existing library retry decision without retaining the provider's
    # exception object, request or response as diagnostic attributes.
    def converted(error):
        if isinstance(error, SafeExecutionError):
            return error
        status = getattr(error, "status_code", None)
        retryable = (isinstance(error, (TimeoutError, ConnectionError))
                     or (isinstance(status, int) and (status in {408, 429} or 500 <= status < 600))
                     or (not isinstance(status, int) and type(error).__name__ in {"APIConnectionError", "APITimeoutError"}))
        return SafeExecutionError(failure_category(error), retryable)

    if inspect.iscoroutinefunction(fn):
        @wraps(fn)
        async def asynchronous(*args, **kwargs):
            with quiet_provider_logs():
                try:
                    return await fn(*args, **kwargs)
                except ExecutionCancelled:
                    raise
                except Exception as error:
                    raise converted(error) from None
        return asynchronous

    @wraps(fn)
    def synchronous(*args, **kwargs):
        with quiet_provider_logs():
            try:
                return fn(*args, **kwargs)
            except ExecutionCancelled:
                raise
            except Exception as error:
                raise converted(error) from None
    return synchronous


@contextmanager
def safe_errors(category=None):
    with quiet_provider_logs():
        try:
            yield
        except ExecutionCancelled:
            raise
        except Exception as error:
            raise SafeExecutionError(category or failure_category(error)) from None
