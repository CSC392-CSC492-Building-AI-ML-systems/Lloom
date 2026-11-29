import asyncio
import logging
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from types import SimpleNamespace

import httpx
import pytest
from openai import AuthenticationError, RateLimitError

from text_lloom.errors import ExecutionCancelled, MESSAGES, SafeExecutionError, quiet_provider_logs, safe_message
from text_lloom.llm import Model, get_embeddings, multi_query_gpt, read_env_settings
from text_lloom.concept_induction import json_load
from text_lloom.llm_openai import call_llm_fn

SENSITIVE = "sk-fake-secret Authorization: Bearer private https://user:password@provider/?key=secret DATASET-TEXT <script>response-body</script>"

def assert_private_absent(text):
    for marker in ("sk-fake", "Authorization:", "user:password", "DATASET-TEXT", "<script>", "provider-body", "response-body"):
        assert marker not in text



@pytest.mark.parametrize("error, category", [
    (TimeoutError(SENSITIVE), "timeout"),
    (ConnectionError(SENSITIVE), "connection"),
    (ValueError(SENSITIVE), "unexpected"),
    (AuthenticationError(SENSITIVE, response=httpx.Response(401, request=httpx.Request("POST", "https://example.invalid")), body={"secret": SENSITIVE}), "authentication"),
    (RateLimitError(SENSITIVE, response=httpx.Response(429, request=httpx.Request("POST", "https://example.invalid")), body={"secret": SENSITIVE}), "rate_limit"),
])
def test_categories_do_not_use_exception_payload(error, category):
    assert safe_message(error) == MESSAGES[category]


def noisy_failure(*args, **kwargs):
    for name in ("openai._base_client", "httpx", "httpx2", "httpcore.connection"):
        logging.getLogger(name).error(SENSITIVE, exc_info=True)
    raise ValueError(SENSITIVE)


def test_chat_and_malformed_response_diagnostics(capsys, caplog):
    async def call(*args):
        return noisy_failure()
    model = SimpleNamespace(fn=call, max_attempts=1)
    assert asyncio.run(multi_query_gpt(model, "{text}", {"text": SENSITIVE})) == (None, None)
    assert asyncio.run(multi_query_gpt(model, "{missing}", {})) == (None, None)
    assert json_load(SENSITIVE) is None
    captured = capsys.readouterr()
    assert_private_absent(captured.out + captured.err + caplog.text)
    assert "Execution failed" in captured.out


def test_sync_embeddings_and_construction_are_safe(capsys, caplog):
    model = SimpleNamespace(batch_size=10, fn=noisy_failure)
    with pytest.raises(SafeExecutionError) as embedding:
        get_embeddings(model, [SENSITIVE])
    with pytest.raises(SafeExecutionError) as construction:
        Model("custom", noisy_failure, None, api_key=SENSITIVE)
    assert str(construction.value) == MESSAGES["configuration"]
    assert_private_absent(str(embedding.value) + caplog.text + capsys.readouterr().out)


def test_environment_errors_do_not_echo_values():
    with pytest.raises(ValueError) as error:
        read_env_settings({"LLM_BASE_URL": "http://localhost", "LLM_API_KEY": "dummy",
                           "LLM_MODEL": "custom", "LLM_EMBED_MODEL": "custom",
                           "LLM_CONTEXT_WINDOW": SENSITIVE})
    assert_private_absent(str(error.value))


def test_overlapping_async_contexts_keep_protection_and_unrelated_logs(caplog):
    async def exercise():
        entered, release = asyncio.Event(), asyncio.Event()
        async def longer():
            with quiet_provider_logs():
                entered.set()
                await release.wait()
                logging.getLogger("httpx2").warning(SENSITIVE)
                logging.getLogger("application").warning("safe application diagnostic")
        task = asyncio.create_task(longer())
        await entered.wait()
        with quiet_provider_logs():
            logging.getLogger("openai.new_child").warning(SENSITIVE)
        logging.getLogger("httpx2").warning("unrelated context provider log")
        release.set()
        await task
    asyncio.run(exercise())
    assert_private_absent(caplog.text)
    assert "safe application diagnostic" in caplog.text
    assert "unrelated context provider log" in caplog.text


def test_overlapping_threads_and_nested_scopes(caplog):
    entered, release = Event(), Event()
    def longer():
        with quiet_provider_logs():
            entered.set()
            assert release.wait(5)
            logging.getLogger("httpcore.connection").warning(SENSITIVE)
    with ThreadPoolExecutor(1) as executor:
        future = executor.submit(longer)
        try:
            assert entered.wait(5)
            with quiet_provider_logs():
                with quiet_provider_logs():
                    logging.getLogger("openai").warning(SENSITIVE)
            logging.getLogger("application").warning("other thread remains visible")
        finally:
            release.set()
        future.result()
    assert_private_absent(caplog.text)
    assert "other thread remains visible" in caplog.text


@pytest.mark.parametrize("provider", ["https://api.openai.com/v1/", "http://localhost:11434/v1/"])
@pytest.mark.parametrize("status, attempts, category", [(401, 1, "authentication"), (429, 2, "rate_limit")])
def test_sanitized_sdk_failures_preserve_retries(provider, status, attempts, category, monkeypatch, caplog, capsys):
    calls = []
    async def create(**kwargs):
        calls.append(kwargs)
        logging.getLogger("openai._base_client").warning(SENSITIVE)
        response = httpx.Response(status, request=httpx.Request("POST", provider + "?key=secret"))
        error_type = AuthenticationError if status == 401 else RateLimitError
        raise error_type(SENSITIVE, response=response, body={"request": SENSITIVE})
    model = SimpleNamespace(name="dummy", args={}, max_attempts=2, fn=call_llm_fn,
                            truncate_fn=lambda model, prompt, **kwargs: prompt,
                            client=SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))))
    monkeypatch.setattr("text_lloom.llm.backoff_delay", lambda attempt: 0)
    assert asyncio.run(multi_query_gpt(model, "{text}", {"text": SENSITIVE})) == (None, None)
    assert len(calls) == attempts
    captured = capsys.readouterr()
    assert MESSAGES[category] in captured.out
    assert_private_absent(captured.out + captured.err + caplog.text)


def test_invalid_sdk_response_has_safe_traceback():
    import traceback
    async def create(**kwargs):
        return SimpleNamespace(choices=[])
    model = SimpleNamespace(name="dummy", args={}, truncate_fn=lambda model, prompt, **kwargs: prompt,
                            client=SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create))))
    with pytest.raises(SafeExecutionError) as failure:
        asyncio.run(call_llm_fn(model, SENSITIVE))
    assert str(failure.value) == MESSAGES["response"]
    assert_private_absent("".join(traceback.format_exception(type(failure.value), failure.value, failure.value.__traceback__)))


def test_cancellation_is_control_flow_not_a_sanitized_failure():
    signal = ExecutionCancelled()
    def cancelled(*args):
        raise signal
    with pytest.raises(ExecutionCancelled) as failure:
        get_embeddings(SimpleNamespace(batch_size=10, fn=cancelled), ["text"])
    assert failure.value is signal
    async def chat(*args):
        raise signal
    with pytest.raises(ExecutionCancelled) as failure:
        asyncio.run(multi_query_gpt(SimpleNamespace(fn=chat), "{text}", {"text": "text"}))
    assert failure.value is signal
