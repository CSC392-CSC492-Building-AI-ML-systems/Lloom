import asyncio
import logging
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from openai import AuthenticationError, RateLimitError

import app.settings as settings
from app.db import get_user_model_settings, initialize_database, save_user_model_settings, transaction
from app.credentials import encryption_key, generate_key
from authenticated_app import create_resource_test_app as create_app, get_models
from text_lloom.llm import DEFAULT_MODEL_NAMES
from offline import offline  # Autouse protection even without the optional -p offline flag.

KEY = "test-secret-never-echo-this"
TEST_USER = {"id": "test-user", "identity_provider": "development"}
ENV = {
    "LLM_BASE_URL": "http://localhost:11434/v1/",
    "LLM_API_KEY": "test-local-secret",
    "LLM_MODEL": "local-chat",
    "LLM_EMBED_MODEL": "local-embed",
    "LLM_CONTEXT_WINDOW": "8192", "LLM_COST": "0,0",
    "LLM_EMBED_COST": "0,0", "LLM_RATE_LIMIT": "1000,0",
}


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch):
    for name in (*ENV, "OPENAI_API_KEY", "OPENAI_BASE_URL", "OPENAI_LOG"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("MODEL_CREDENTIAL_ENCRYPTION_KEY", generate_key())
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("LLM_DEV_AUTH_BYPASS", "true")
    monkeypatch.setenv("OAUTH_TRANSACTION_SECRET", generate_key())


@pytest.fixture
def client(monkeypatch, tmp_path):
    path = str(tmp_path / "settings.db")
    monkeypatch.setenv("LLOOM_DB_PATH", path)
    with TestClient(create_app()) as client:
        yield client, path


def put(client, model="default", key=KEY, **extra):
    return client.put("/settings/models", json={"provider": "openai", "model": model, "apiKey": key, **extra})


def names(models):
    return {role: model.name for role, model in models.items()}


def test_unconfigured_metadata_and_no_body_test(client):
    api, path = client
    assert api.get("/settings/models").json() == {"provider": "openai", "model": "default", "hasKey": False, "credentialSource": "none"}
    assert api.post("/settings/models/test").status_code == 400
    with pytest.raises(HTTPException) as error:
        api.app.state.get_models_for_user(TEST_USER)
    assert error.value.detail == "No model configured"


@pytest.mark.parametrize("model", ["default", *sorted(settings.CHAT_MODELS)])
def test_save_get_and_construct_models(client, model):
    api, path = client
    response = put(api, model)
    assert response.status_code == 200
    assert response.json() == {"provider": "openai", "model": model, "hasKey": True, "credentialSource": "saved"}
    assert KEY not in api.get("/settings/models").text
    models = api.app.state.get_models_for_user(TEST_USER)
    expected = DEFAULT_MODEL_NAMES if model == "default" else {**DEFAULT_MODEL_NAMES, **{role: model for role in ("distill_model", "synth_model", "score_model")}}
    assert names(models) == expected
    assert all(str(item.client.base_url) == settings.OPENAI_URL for item in models.values())
    asyncio.run(settings.close_models(models))


def test_blank_key_keeps_saved_credential_and_persists_across_app_instances(client):
    api, path = client
    assert put(api).status_code == 200
    assert put(api, "gpt-4o", "  ").status_code == 200
    assert api.put("/settings/models", json={"provider": "openai", "model": "gpt-4o"}).status_code == 200
    with transaction(path) as connection:
        assert get_user_model_settings(connection, "test-user", encryption_key())["api_key"] == KEY
    with TestClient(create_app()) as other:
        assert other.get("/settings/models").json()["model"] == "gpt-4o"


def test_blank_key_never_copies_environment_credentials(client, monkeypatch):
    api, path = client
    monkeypatch.setenv("OPENAI_API_KEY", KEY)
    assert put(api, key="").status_code == 400
    assert api.post("/settings/models/test", json={"provider": "openai", "model": "default", "apiKey": ""}).status_code == 400
    with transaction(path) as connection:
        assert get_user_model_settings(connection, "test-user", encryption_key()) is None


def test_removing_saved_credential_restores_only_the_explicit_development_fallback(client, monkeypatch):
    api, path = client
    for name, value in ENV.items():
        monkeypatch.setenv(name, value)
    assert put(api).status_code == 200
    removed = api.delete("/settings/models", headers={"Origin": "http://localhost:3000"})
    assert removed.status_code == 204
    assert api.get("/settings/models").json()["credentialSource"] == "development"
    models = api.app.state.get_models_for_user(TEST_USER)
    assert models["score_model"].name == "local-chat"
    asyncio.run(settings.close_models(models))
    with transaction(path) as connection:
        assert get_user_model_settings(connection, "test-user", encryption_key()) is None


def test_configuration_precedence_and_custom_env_models(client, monkeypatch):
    api, path = client
    monkeypatch.setenv("OPENAI_API_KEY", "test-openai-fallback")
    assert api.get("/settings/models").json()["model"] == "default"
    for name, value in ENV.items():
        monkeypatch.setenv(name, value)
    response = api.get("/settings/models").json()
    assert response == {"provider": "other", "model": "local-chat", "hasKey": True, "credentialSource": "development", "baseUrl": ENV["LLM_BASE_URL"]}
    models = api.app.state.get_models_for_user(TEST_USER)
    assert models["score_model"].name == "local-chat"
    assert models["cluster_model"].name == "local-embed"
    asyncio.run(settings.close_models(models))
    assert put(api).status_code == 200
    monkeypatch.setenv("LLM_COST", KEY)  # Bad env must not override saved settings.
    assert api.get("/settings/models").json()["provider"] == "openai"
    models = api.app.state.get_models_for_user(TEST_USER)
    assert names(models) == DEFAULT_MODEL_NAMES
    asyncio.run(settings.close_models(models))


def test_openai_environment_defaults_are_fresh_and_not_rerouted(client, monkeypatch):
    api, path = client
    monkeypatch.setenv("OPENAI_API_KEY", KEY)
    monkeypatch.setenv("OPENAI_BASE_URL", "http://do-not-use.invalid/v1")
    first, second = (api.app.state.get_models_for_user(TEST_USER), api.app.state.get_models_for_user(TEST_USER))
    assert names(first) == DEFAULT_MODEL_NAMES
    assert all(first[role].client is not second[role].client for role in first)
    assert all(str(model.client.base_url) == settings.OPENAI_URL for model in first.values())
    asyncio.run(settings.close_models(first))
    asyncio.run(settings.close_models(second))


@pytest.mark.parametrize("bad", [
    {"LLM_BASE_URL": "http://localhost:11434/v1"},
    {**ENV, "LLM_CONTEXT_WINDOW": KEY},
    {**ENV, "LLM_COST": KEY},
    {**ENV, "LLM_BASE_URL": "not-a-url"},
    {key: value for key, value in ENV.items() if key != "LLM_EMBED_COST"},
])
def test_invalid_environment_does_not_fall_back_or_echo_values(client, monkeypatch, bad, caplog):
    api, path = client
    monkeypatch.setenv("OPENAI_API_KEY", KEY)
    for name, value in bad.items():
        monkeypatch.setenv(name, value)
    response = api.get("/settings/models")
    assert response.status_code == 400
    assert KEY not in response.text + caplog.text
    with pytest.raises(HTTPException) as error:
        api.app.state.get_models_for_user(TEST_USER)
    assert KEY not in str(error.value)


@pytest.mark.parametrize("row", [
    ("openai", "default", ""), ("other", "default", KEY), ("openai", "unknown", KEY),
])
def test_incomplete_saved_configuration_does_not_fall_back(client, monkeypatch, row):
    api, path = client
    monkeypatch.setenv("OPENAI_API_KEY", "test-fallback")
    with transaction(path) as connection:
        save_user_model_settings(connection, "test-user", row[0], row[1], row[2], encryption_key())
    if not row[2]:
        assert api.get("/settings/models").json()["hasKey"] is False
    else:
        assert api.get("/settings/models").status_code == 400
    with pytest.raises(HTTPException):
        api.app.state.get_models_for_user(TEST_USER)


@pytest.mark.parametrize("body", [
    {"provider": "other", "model": "default", "apiKey": KEY},
    {"provider": "openai", "model": "unknown", "apiKey": KEY},
    {"provider": "openai", "model": "text-embedding-3-large", "apiKey": KEY},
    {"provider": "openai", "model": "default", "apiKey": [KEY]},
    {"provider": "openai", "model": "default", "apiKey": KEY, "baseUrl": KEY},
    [{"apiKey": KEY}], {},
])
@pytest.mark.parametrize("endpoint", ["/settings/models", "/settings/models/test"])
def test_invalid_inputs_do_not_echo_credentials(client, caplog, body, endpoint):
    api, _ = client
    response = api.request("PUT" if endpoint.endswith("models") else "POST", endpoint, json=body)
    assert response.status_code == 422
    assert KEY not in response.text + caplog.text


def test_invalid_json_does_not_echo_credentials(client):
    api, _ = client
    response = api.put("/settings/models", content='{"apiKey":"' + KEY, headers={"Content-Type": "application/json"})
    assert response.status_code == 422
    assert KEY not in response.text


def test_display_url_removes_credentials_queries_and_known_keys(client, monkeypatch):
    api, _ = client
    for name, value in ENV.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setenv("LLM_BASE_URL", f"http://username:{KEY}@localhost:11434/v1/{ENV['LLM_API_KEY']}?api_key={KEY}#secret")
    response = api.get("/settings/models")
    assert response.status_code == 200
    assert KEY not in response.text
    assert ENV["LLM_API_KEY"] not in response.text
    assert "username" not in response.text
    assert "?" not in response.json()["baseUrl"]


def test_test_call_is_bounded_and_unsaved_settings_do_not_persist(client, monkeypatch):
    api, path = client
    captured = []
    from openai.resources.chat.completions import AsyncCompletions

    async def completion(resource, **kwargs):
        captured.append((resource._client, kwargs))
        return SimpleNamespace(choices=[])

    monkeypatch.setattr(AsyncCompletions, "create", completion)
    response = api.post("/settings/models/test", json={"provider": "openai", "model": "gpt-4o", "apiKey": KEY})
    assert response.json() == {"ok": True, "error": None}
    assert len(captured) == 1
    client_used, request = captured[0]
    assert request == {"model": "gpt-4o", "messages": [{"role": "user", "content": "Reply with OK."}], "max_tokens": 5}
    assert client_used.timeout == 10.0 and client_used.max_retries == 0
    assert client_used.is_closed()
    with transaction(path) as connection:
        assert get_user_model_settings(connection, "test-user", encryption_key()) is None


@pytest.mark.parametrize("body", [None, "null", "blank"])
def test_saved_configuration_can_be_tested_without_new_key(client, monkeypatch, body):
    api, _ = client
    put(api)
    from openai.resources.chat.completions import AsyncCompletions
    call = AsyncMock(return_value=SimpleNamespace(choices=[]))
    monkeypatch.setattr(AsyncCompletions, "create", call)
    if body == "blank":
        response = api.post("/settings/models/test", json={"provider": "openai", "model": "default", "apiKey": ""})
    else:
        response = api.post("/settings/models/test", content=body, headers={"Content-Type": "application/json"})
    assert response.json()["ok"] is True
    assert call.await_count == 1
    assert call.call_args.kwargs["model"] == DEFAULT_MODEL_NAMES["score_model"]


@pytest.mark.parametrize("code, expected", [(401, "Authentication"), (429, "quota")])
def test_provider_errors_and_sdk_logs_are_sanitized(client, monkeypatch, caplog, code, expected):
    api, _ = client
    from openai.resources.chat.completions import AsyncCompletions

    async def failure(*args, **kwargs):
        for name in ("openai._base_client", "httpx", "httpcore.http11"):
            logging.getLogger(name).warning("Sensitive provider payload %s", KEY)
        response = httpx.Response(code, request=httpx.Request("POST", f"http://localhost/?key={KEY}"))
        error_class = AuthenticationError if code == 401 else RateLimitError
        raise error_class(KEY, response=response, body={"api_key": KEY})

    monkeypatch.setattr(AsyncCompletions, "create", failure)
    caplog.set_level(logging.DEBUG)
    response = api.post("/settings/models/test", json={"provider": "openai", "model": "default", "apiKey": KEY})
    assert response.status_code == 200
    assert response.json()["ok"] is False
    assert expected in response.json()["error"]
    assert KEY not in response.text + caplog.text


def test_injected_factory_retains_ownership(client, fake_models):
    _, path = client
    models = fake_models()
    score = models["score_model"]
    score.client.with_options = lambda **kwargs: score.client
    score.client.chat.completions.create = AsyncMock(return_value=SimpleNamespace(choices=[]))
    with TestClient(create_app(get_models=lambda: models)) as injected:
        assert injected.app.state.job_manager.close_models is None
        assert injected.post("/settings/models/test").json()["ok"] is True
    assert not score.client.is_closed()
    asyncio.run(settings.close_models(models))


def test_cleanup_deduplicates_clients_and_continues_after_failure():
    closed = []
    async def close():
        closed.append(asyncio.get_running_loop())
    def bad_close():
        raise RuntimeError(KEY)
    shared = SimpleNamespace(client=SimpleNamespace(close=close))
    asyncio.run(settings.close_models({"one": SimpleNamespace(client=SimpleNamespace(close=bad_close)), "two": shared, "three": shared}))
    assert len(closed) == 1


def test_app_factory_keeps_its_database_path(client, monkeypatch, tmp_path):
    api, _ = client
    put(api)
    other_path = str(tmp_path / "other.db")
    initialize_database(other_path)
    with transaction(other_path) as connection:
        connection.execute("INSERT INTO users (id,identity_provider,provider_sub,created_at,updated_at) VALUES ('test-user','development','test-user','t','t')")
        save_user_model_settings(connection, "test-user", "openai", "gpt-4o", KEY, encryption_key())
    monkeypatch.setenv("LLOOM_DB_PATH", other_path)
    bound = api.app.state.get_models_for_user(TEST_USER)
    assert names(bound) == DEFAULT_MODEL_NAMES
    assert api.app.state.owns_models is True
    asyncio.run(settings.close_models(bound))


def test_unsaved_test_does_not_change_existing_settings(client, monkeypatch):
    api, path = client
    put(api)
    from openai.resources.chat.completions import AsyncCompletions
    monkeypatch.setattr(AsyncCompletions, "create", AsyncMock(return_value=SimpleNamespace(choices=[])))
    assert api.post("/settings/models/test", json={"provider": "openai", "model": "gpt-4o", "apiKey": "different-test-key"}).json()["ok"] is True
    with transaction(path) as connection:
        saved = get_user_model_settings(connection, "test-user", encryption_key())
    assert saved["api_key"] == KEY and saved["model"] == "default"


@pytest.mark.parametrize("error, text", [(TimeoutError(KEY), "timed out"), (ConnectionError(KEY), "Unable to connect"), (RuntimeError(KEY), "failed")])
def test_other_provider_failures_are_safe_and_cleanup(client, monkeypatch, error, text):
    api, _ = client
    from openai.resources.chat.completions import AsyncCompletions
    monkeypatch.setattr(AsyncCompletions, "create", AsyncMock(side_effect=error))
    response = api.post("/settings/models/test", json={"provider": "openai", "model": "default", "apiKey": KEY})
    assert response.json()["ok"] is False
    assert text in response.json()["error"]
    assert KEY not in response.text


def test_logging_suppression_is_context_local():
    import contextvars
    from text_lloom.errors import ProviderLogFilter
    log_filter = ProviderLogFilter()
    record = SimpleNamespace(name="httpx")
    with settings.quiet_provider_logs():
        assert not log_filter.filter(record)
        assert contextvars.Context().run(log_filter.filter, record)
        assert log_filter.filter(SimpleNamespace(name="application"))
    assert log_filter.filter(record)


def test_probe_enforces_wall_clock_deadline_and_closes_on_timeout(client, monkeypatch):
    api, _ = client
    from openai.resources.chat.completions import AsyncCompletions
    calls = []
    cancelled = []

    async def hang(resource, **kwargs):
        calls.append(resource._client)
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.append(True)

    monkeypatch.setattr(AsyncCompletions, "create", hang)
    started = time.monotonic()
    response = api.post("/settings/models/test", json={"provider": "openai", "model": "default", "apiKey": KEY})
    assert time.monotonic() - started < 15
    assert response.json()["ok"] is False
    assert "timed out" in response.json()["error"]
    assert len(calls) == 1 and cancelled == [True]
    assert calls[0].is_closed()


def test_offline_guard_blocks_the_actual_sdk_transport():
    from openai import APIConnectionError

    async def check():
        models = settings.default_models(KEY, base_url=settings.OPENAI_URL)
        try:
            client = models["score_model"].client.with_options(max_retries=0)
            with pytest.raises((APIConnectionError, AssertionError)) as error:
                await client.chat.completions.create(
                    model=models["score_model"].name,
                    messages=[{"role": "user", "content": "This request is blocked before network access."}],
                    max_tokens=1,
                )
            assert "Network access is disabled" in str(error.value) + str(error.value.__cause__)
        finally:
            await settings.close_models(models)

    asyncio.run(check())


def test_sdk_does_not_retry_a_failed_probe(client, fake_models):
    import json
    import openai._base_client as sdk

    http = getattr(sdk, "httpx2", None) or sdk.httpx
    requests = []

    def reject(request):
        requests.append(request)
        return http.Response(429, json={"error": {"message": KEY, "type": "rate_limit_error"}})

    mock_http = http.AsyncClient(transport=http.MockTransport(reject))
    models = fake_models()
    score = models["score_model"]
    copy_client = score.client.with_options
    score.client.with_options = lambda **options: copy_client(http_client=mock_http, **options)
    try:
        with TestClient(create_app(get_models=lambda: models)) as api:
            response = api.post("/settings/models/test")
        assert response.json()["ok"] is False
        assert "quota" in response.json()["error"]
        assert KEY not in response.text
        assert len(requests) == 1
        assert requests[0].url.path == "/v1/chat/completions"
        assert json.loads(requests[0].content)["max_tokens"] == 5
    finally:
        asyncio.run(mock_http.aclose())
        asyncio.run(settings.close_models(models))
