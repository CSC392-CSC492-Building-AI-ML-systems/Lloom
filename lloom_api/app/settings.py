import asyncio
import inspect
import os
from typing import Literal
from urllib.parse import quote, urlsplit, urlunsplit

from fastapi import APIRouter, Body, HTTPException, Request, Depends
from pydantic import BaseModel, ConfigDict, SecretStr, field_validator

from app.db import get_user_model_settings, save_user_model_settings, transaction, user_exists
from app.credentials import CredentialKeyError, encryption_key
from text_lloom.llm import DEFAULT_MODEL_NAMES, build_models, default_models, read_env_settings
from text_lloom.llm_openai import MODEL_INFO
from text_lloom.errors import provider_diagnostics, quiet_provider_logs
from app.auth import require_authenticated
from app.limits import rate_limited

OPENAI_URL = "https://api.openai.com/v1/"
CHAT_MODELS = {name for name, info in MODEL_INFO.items() if "context_window" in info}
router = APIRouter(prefix="/settings/models", tags=["settings"])


class ModelSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)
    provider: Literal["openai"]
    model: str
    apiKey: SecretStr = SecretStr("")

    @field_validator("model")
    @classmethod
    def supported_model(cls, value: str) -> str:
        value = value.strip()
        if value != "default" and value not in CHAT_MODELS:
            raise ValueError("Select default or a registered chat model.")
        return value


class SettingsResponse(BaseModel):
    provider: Literal["openai", "other"]
    model: str
    hasKey: bool
    credentialSource: Literal["saved", "development", "none"]
    baseUrl: str | None = None


class TestResponse(BaseModel):
    ok: bool
    error: str | None


def validate_environment(config: dict) -> None:
    # Validate metadata without constructing clients. Unknown models need explicit values.
    try:
        url = urlsplit(config["base_url"])
        if url.scheme not in {"http", "https"} or not url.hostname:
            raise ValueError()
        url.port
        if not config["model"].strip() or not config["embed_model"].strip():
            raise ValueError()
        for name, fields in (
            (config["model"], ("context_window", "cost", "rate_limit")),
            (config["embed_model"], ("embed_cost",)),
        ):
            if name not in MODEL_INFO and any(field not in config for field in fields):
                raise ValueError()
        if config["model"] in MODEL_INFO and config["model"] not in CHAT_MODELS:
            raise ValueError()
    except (ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(400, "Invalid LLM_* configuration. Check the URL, required settings and model metadata.") from None


def read_configuration(db_path: str, user: dict, auth_settings=None) -> dict:
    key = encryption_key()
    with transaction(db_path) as connection:
        saved = get_user_model_settings(connection, user["id"], key)
    if saved is not None:
        if saved["provider"] != "openai" or saved["model"] not in CHAT_MODELS | {"default"} or not isinstance(saved["api_key"], str):
            raise HTTPException(400, "Invalid saved model settings. Save a supported provider and model.")
        return {"provider": "openai", "model": saved["model"], "api_key": saved["api_key"], "base_url": OPENAI_URL,
                "credential_source": "saved"}
    is_local_developer = (user.get("identity_provider") == "development" and auth_settings is not None
                          and auth_settings.app_env == "development" and auth_settings.dev_auth_bypass)
    if not is_local_developer:
        return {"provider": "openai", "model": "default", "api_key": "", "base_url": OPENAI_URL,
                "credential_source": "none"}
    try:
        config = read_env_settings(os.environ)
    except (ValueError, TypeError):
        raise HTTPException(400, "Invalid LLM_* configuration. Check the required settings and numeric values.") from None
    if config is not None:
        validate_environment(config)
        return {**config, "provider": "other", "credential_source": "development"}
    api_key = os.environ.get("OPENAI_API_KEY", "")
    return {"provider": "openai", "model": "default", "api_key": api_key, "base_url": OPENAI_URL,
            "credential_source": "development" if api_key.strip() else "none"}


def settings_response(config: dict) -> SettingsResponse:
    key = config["api_key"]
    # Even a mistakenly configured model name must not echo a known credential.
    if key and key == config["model"]:
        raise HTTPException(400, "Invalid model configuration.")
    base_url = None
    if config["provider"] == "other":
        url = urlsplit(config["base_url"])
        host = f"[{url.hostname}]" if ":" in url.hostname else url.hostname
        if url.port is not None:
            host += f":{url.port}"
        base_url = urlunsplit((url.scheme, host, url.path, "", ""))
        for secret in (key, os.environ.get("OPENAI_API_KEY"), os.environ.get("LLM_API_KEY")):
            if secret:
                base_url = base_url.replace(secret, "[redacted]").replace(quote(secret, safe=""), "[redacted]")
    return SettingsResponse(provider=config["provider"], model=config["model"], hasKey=bool(key.strip()),
                            credentialSource=config.get("credential_source", "none"), baseUrl=base_url)


@provider_diagnostics
def build_configuration(config: dict) -> dict:
    if not config["api_key"].strip():
        raise HTTPException(400, "No model configured")
    try:
        if config["provider"] == "openai" and config["model"] == "default":
            return default_models(config["api_key"], base_url=OPENAI_URL)
        return build_models({**config, "embed_model": config.get("embed_model", DEFAULT_MODEL_NAMES["cluster_model"])})
    except Exception:
        # Constructors and SDK errors may include configuration values. Never forward them.
        raise HTTPException(400, "Unable to construct models. Check model configuration and metadata.") from None


def configured_models(db_path: str, user: dict, auth_settings=None, config: dict | None = None) -> dict:
    selected = config if config is not None else read_configuration(db_path, user, auth_settings)
    return build_configuration(selected)


def supplied_configuration(body: ModelSettings, connection, user_id: str) -> dict:
    key = body.apiKey.get_secret_value().strip()
    if not key:
        saved = get_user_model_settings(connection, user_id, encryption_key())
        if saved is None or saved["provider"] != "openai" or not isinstance(saved["api_key"], str) or not saved["api_key"].strip():
            raise HTTPException(400, "Enter an API key. A blank key can only preserve a previously saved UI key.")
        key = saved["api_key"]
    return {"provider": "openai", "model": body.model, "api_key": key, "base_url": OPENAI_URL,
            "credential_source": "saved"}


@provider_diagnostics
async def close_models(models: dict) -> None:
    # Only callers that own these models call this helper. Deduplicate shared clients.
    closed = set()
    for model in models.values():
        client = getattr(model, "client", None)
        if client is None or id(client) in closed:
            continue
        closed.add(id(client))
        try:
            close = getattr(client, "close", None)
            if close is not None:
                result = close()
                if inspect.isawaitable(result):
                    await result
        except Exception:
            # Cleanup must not hide a work error or log provider credentials.
            pass


def connection_error(error: Exception) -> str:
    code = getattr(error, "status_code", None)
    if code in {401, 403}:
        return "Authentication failed. Check the API key and account permissions."
    if code == 429:
        return "The provider rejected the request due to rate or quota limits. Try again later."
    if code == 404:
        return "The model or API endpoint is unavailable. Check the configured model."
    if isinstance(error, (TimeoutError, asyncio.TimeoutError)) or type(error).__name__ == "APITimeoutError":
        return "The connection test timed out. Check the provider and try again."
    if isinstance(error, ConnectionError) or type(error).__name__ == "APIConnectionError":
        return "Unable to connect to the provider. Check the endpoint and network."
    return "The connection test failed. Check the model, credentials and provider configuration."


@router.get("", response_model=SettingsResponse, response_model_exclude_none=True)
def read_model_settings(request: Request, user: dict = Depends(require_authenticated)):
    try:
        return settings_response(read_configuration(request.app.state.db_path, user, request.app.state.auth_settings))
    except CredentialKeyError:
        raise HTTPException(503, "Saved model credentials are unavailable. Contact the administrator.") from None


@router.put("", response_model=SettingsResponse, response_model_exclude_none=True)
def write_model_settings(body: ModelSettings, request: Request, user: dict = Depends(require_authenticated)):
    key = encryption_key()
    if key is None:
        raise HTTPException(503, "Model credential storage is not configured.")
    try:
        with transaction(request.app.state.db_path, immediate=True) as connection:
            if not user_exists(connection, user["id"]):
                raise HTTPException(401, "Your session has expired. Sign in again.")
            config = supplied_configuration(body, connection, user["id"])
            response = settings_response(config)
            save_user_model_settings(connection, user["id"], config["provider"], config["model"], config["api_key"], key)
    except CredentialKeyError:
        raise HTTPException(503, "Saved model credentials are unavailable. Contact the administrator.") from None
    return response


@router.delete("", status_code=204)
def remove_model_credentials(request: Request, user: dict = Depends(require_authenticated)):
    """Idempotently remove this user's saved encrypted provider credential."""
    with transaction(request.app.state.db_path, immediate=True) as connection:
        if not user_exists(connection, user["id"]):
            raise HTTPException(401, "Your session has expired. Sign in again.")
        connection.execute("DELETE FROM user_model_settings WHERE user_id=?", (user["id"],))
    return None


@router.post("/test", response_model=TestResponse, dependencies=[Depends(rate_limited("model_test"))])
@provider_diagnostics
async def test_model_settings(request: Request, body: ModelSettings | None = Body(default=None), user: dict = Depends(require_authenticated)):
    owned = request.app.state.owns_models
    if body is None:
        if owned:
            try:
                config = read_configuration(request.app.state.db_path, user, request.app.state.auth_settings)
            except CredentialKeyError:
                raise HTTPException(503, "Saved model credentials are unavailable. Contact the administrator.") from None
            models = build_configuration(config)
        else:
            models = request.app.state.get_models()
    else:
        try:
            with transaction(request.app.state.db_path) as connection:
                config = supplied_configuration(body, connection, user["id"])
        except CredentialKeyError:
            raise HTTPException(503, "Saved model credentials are unavailable. Contact the administrator.") from None
        models = build_configuration(config)
    with quiet_provider_logs():
        try:
            score = models["score_model"]
            client = score.client.with_options(timeout=10.0, max_retries=0)
            await asyncio.wait_for(client.chat.completions.create(
                model=score.name, messages=[{"role": "user", "content": "Reply with OK."}], max_tokens=5,
            ), timeout=10.0)
            return TestResponse(ok=True, error=None)
        except Exception as error:
            return TestResponse(ok=False, error=connection_error(error))
        finally:
            if owned:
                await close_models(models)
