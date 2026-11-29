"""
llm.py
------
This file contains utility functions for processing calls to LLMs.
"""

# IMPORTS ================================
import numpy as np
import asyncio
import math
import random
from functools import partial

# Local imports
if __package__ is None or __package__ == '':
    # uses current directory visibility
    from llm_openai import *
    from errors import ExecutionCancelled, SafeExecutionError, provider_diagnostics, safe_errors, safe_message
else:
    # uses current package visibility
    from .llm_openai import *
    from .errors import ExecutionCancelled, SafeExecutionError, provider_diagnostics, safe_errors, safe_message

# MODEL CLASSES ================================
class Model:
    # Specification to run LLooM operator with a specific large language model
    # - name: str, name of the model (ex: "gpt-3.5-turbo")
    # - setup_fn: function, function to set up the LLM client
    # - fn: function, function to call the model (i.e., to run LLM prompt)
    # - api_key: str (optional), API key
    # - rate_limit: tuple (optional), (n_requests, wait_time_secs)
    def __init__(self, name, setup_fn, fn, api_key=None, rate_limit=None, **args):
        self.name = name
        self.setup_fn = setup_fn
        self.fn = fn
        self.rate_limit = rate_limit
        with safe_errors("configuration"):
            self.client = setup_fn(api_key)
        self.args = args


class EmbedModel:
    # Specification to run LLooM operator with a specific embedding model
    # - name: str, name of the model (ex: "text-embedding-ada-002")
    # - setup_fn: function, function to set up the embedding client
    # - fn: function, function to call the model (i.e., to fetch embedding)
    # - api_key: str (optional), API key
    # - batch_size: int (optional), maximum batch size for embeddings (None for no batching)
    def __init__(self, name, setup_fn, fn, api_key=None, batch_size=None, **args):
        self.name = name
        self.setup_fn = setup_fn
        self.fn = fn
        self.batch_size = batch_size
        with safe_errors("configuration"):
            self.client = setup_fn(api_key)
        self.args = args


# OpenAI MODEL CLASSES ================================
class OpenAIModel(Model):
    # OpenAIModel class for OpenAI LLMs
    # Adds the following parameters for token and cost tracking:
    # - context_window: int (optional), total tokens shared between input and output
    # - cost: float (optional), cost per token (input_cost, output_cost)
    # - base_url: str (optional), URL of an OpenAI-compatible API (ex: Gemini, Ollama)
    def __init__(self, name, api_key, setup_fn=setup_llm_fn, fn=call_llm_fn, rate_limit=None, context_window=None, cost=None, base_url=None, **args):
        if base_url is not None:
            setup_fn = partial(setup_fn, base_url=base_url)
        super().__init__(name, setup_fn, fn, api_key, rate_limit, **args)
        # OpenAI-specific setup
        # TODO: add helpers to support token and cost tracking for other models
        self.truncate_fn = truncate_tokens_fn  # called in llm_openai.py call_llm_fn()
        self.cost_fn = cost_fn  # called in concept_induction.py calc_cost()
        self.count_tokens_fn = count_tokens_fn  # called in workbench.py estimate_gen_cost()

        if context_window is None:
            context_window = get_context_window(name)
        self.context_window = context_window
        
        if cost is None:
            cost = get_cost(name)
        self.cost = cost

        if rate_limit is None:
            rate_limit = get_rate_limit(name)
        self.rate_limit = rate_limit

class OpenAIEmbedModel(EmbedModel):
    # OpenAIEmbedModel class for OpenAI embedding models
    # Adds the following parameters for cost tracking:
    # - cost: float (optional), cost per token (input_cost, output_cost)
    # - base_url: str (optional), URL of an OpenAI-compatible API (ex: Gemini, Ollama)
    def __init__(self, name, setup_fn=setup_embed_fn, fn=call_embed_fn, api_key=None, batch_size=2048, cost=None, base_url=None, **args):
        if base_url is not None:
            setup_fn = partial(setup_fn, base_url=base_url)
        super().__init__(name, setup_fn, fn, api_key, batch_size, **args)
        # OpenAI-specific setup
        self.count_tokens_fn = count_tokens_fn  # called in llm_openai.py call_embed_fn()
        if cost is None:
            cost = get_cost(name)
        self.cost = cost


# MODEL CONFIG HELPERS ================================

# Keep the notebook's default mix in one place. Embedding is not a chat model.
DEFAULT_MODEL_NAMES = {
    "distill_model": "gpt-4o-mini",
    "cluster_model": "text-embedding-3-large",
    "synth_model": "gpt-4o",
    "score_model": "gpt-4o-mini",
}


def default_models(api_key, base_url=None, models=None):
    result = dict(models or {})
    for role, name in DEFAULT_MODEL_NAMES.items():
        if result.get(role) is None:
            model_class = OpenAIEmbedModel if role == "cluster_model" else OpenAIModel
            result[role] = model_class(name=name, api_key=api_key, base_url=base_url)
    return result


# Fill only missing roles, preserving explicit notebook models and existing env behavior.
def models_from_env(env, models=None):
    result = {role: (models or {}).get(role) for role in DEFAULT_MODEL_NAMES}
    if not any(model is None for model in result.values()):
        return result
    settings = read_env_settings(env)
    if settings is not None:
        env_models = build_models(settings)
        return {role: model or env_models[role] for role, model in result.items()}
    if "OPENAI_API_KEY" not in env:
        raise Exception("API key not found. Please set the OPENAI_API_KEY environment variable by running: `os.environ['OPENAI_API_KEY'] = 'your_key'`")
    return default_models(env.get("OPENAI_API_KEY"), models=result)

# Parses a "a,b" setting into a pair of numbers, ex: "1000,0" -> (1000, 0)
# - text: str, the raw value (ex: from an environment variable)
# - var_name: str, name of the setting, used in error messages
# - kind: type, int or float, the type of both numbers
def parse_pair(text, var_name, kind=float):
    parts = text.split(",")
    if len(parts) != 2:
        raise ValueError("Model metadata must be two comma-separated values, like 1000,0.")
    try:
        pair = tuple(kind(part) for part in parts)
    except ValueError:
        raise ValueError("Model metadata must be two numbers of the required type.") from None
    if not all(math.isfinite(value) and value >= 0 for value in pair):
        raise ValueError("Model metadata must be finite and not negative.")
    return pair

# Builds the models LLooM uses from a settings dict (ex: read from environment variables),
# all talking to one OpenAI-compatible API (ex: Gemini, Ollama).
# Required settings:
# - base_url, api_key: where the API is and how to log in
# - model: name of the chat model (used to distill, synthesize and score)
# - embed_model: name of the embedding model
# Optional settings, needed only for models not in our defaults (they are never guessed):
# - context_window, cost, rate_limit: for the chat model (see OpenAIModel)
# - embed_cost: cost per token for the embedding model, (input_cost, output_cost)
# Output: dict with keys distill_model, cluster_model, synth_model, score_model
def build_models(config):
    required = ["base_url", "api_key", "model", "embed_model"]
    missing = [key for key in required if key not in config]
    if missing:
        raise ValueError(f"Missing model settings: {', '.join(missing)}")

    chat_settings = {
        "api_key": config["api_key"],
        "base_url": config["base_url"],
        "context_window": config.get("context_window"),
        "cost": config.get("cost"),
        "rate_limit": config.get("rate_limit"),
    }
    embed_model = OpenAIEmbedModel(
        config["embed_model"],
        api_key=config["api_key"],
        base_url=config["base_url"],
        cost=config.get("embed_cost"),
    )
    return {
        "distill_model": OpenAIModel(config["model"], **chat_settings),
        "cluster_model": embed_model,
        "synth_model": OpenAIModel(config["model"], **chat_settings),
        "score_model": OpenAIModel(config["model"], **chat_settings),
    }

# Reads model settings from environment variables (ex: loaded from a .env file) for build_models.
# Returns None if LLM_BASE_URL is not set, which means "use the default OpenAI models".
# Required once LLM_BASE_URL is set: LLM_API_KEY, LLM_MODEL, LLM_EMBED_MODEL
# Optional (needed only for models not in our defaults):
# - LLM_CONTEXT_WINDOW: whole number, ex: 8192
# - LLM_COST, LLM_EMBED_COST: "input_cost,output_cost" per token, ex: 0,0
# - LLM_RATE_LIMIT: "n_requests,wait_time_secs", ex: 1000,0
def read_env_settings(env):
    if not env.get("LLM_BASE_URL"):
        return None

    required = {"api_key": "LLM_API_KEY", "model": "LLM_MODEL", "embed_model": "LLM_EMBED_MODEL"}
    missing = [var for var in required.values() if not env.get(var)]
    if missing:
        raise ValueError(f"LLM_BASE_URL is set, so please also set: {', '.join(missing)}")
    settings = {"base_url": env["LLM_BASE_URL"]}
    settings.update({key: env[var] for key, var in required.items()})

    if env.get("LLM_CONTEXT_WINDOW"):
        text = env["LLM_CONTEXT_WINDOW"]
        if not text.isdecimal() or int(text) < 1:
            raise ValueError("LLM_CONTEXT_WINDOW must be a whole number of at least 1.")
        settings["context_window"] = int(text)
    if env.get("LLM_COST"):
        settings["cost"] = parse_pair(env["LLM_COST"], "LLM_COST")
    if env.get("LLM_EMBED_COST"):
        settings["embed_cost"] = parse_pair(env["LLM_EMBED_COST"], "LLM_EMBED_COST")
    if env.get("LLM_RATE_LIMIT"):
        rate_limit = parse_pair(env["LLM_RATE_LIMIT"], "LLM_RATE_LIMIT", kind=int)
        if rate_limit[0] < 1:
            raise ValueError("LLM_RATE_LIMIT must allow at least 1 request.")
        settings["rate_limit"] = rate_limit
    return settings


# RETRY HELPERS ================================
DEFAULT_MAX_ATTEMPTS = 4  # total tries per query (1 call + 3 retries)
BACKOFF_BASE_SECS = 1  # wait before the first retry, before jitter
BACKOFF_CAP_SECS = 30  # longest wait between retries
RETRYABLE_STATUS_CODES = {408, 429}  # request timeout, rate limit (5xx is checked separately)
RETRYABLE_ERROR_NAMES = {"APIConnectionError", "APITimeoutError"}  # OpenAI errors with no status code

# Returns True if the error is temporary and worth retrying
def is_retryable(error):
    if isinstance(error, SafeExecutionError):
        return error.retryable
    if isinstance(error, (TimeoutError, ConnectionError)):  # built-in timeout or dropped connection
        return True
    status = getattr(error, "status_code", None)  # HTTP status, if the error has one
    if isinstance(status, int):
        return status in RETRYABLE_STATUS_CODES or 500 <= status < 600  # rate limit, timeout or server error
    return type(error).__name__ in RETRYABLE_ERROR_NAMES  # OpenAI connection or timeout error

# Returns how long to wait before retrying; grows with each attempt (exponential backoff)
def backoff_delay(attempt):
    delay = min(BACKOFF_CAP_SECS, BACKOFF_BASE_SECS * 2 ** attempt)  # 1, 2, 4, 8... seconds, capped
    return delay / 2 + random.uniform(0, delay / 2)  # equal jitter: between half and all of delay


# CUSTOM LLM API WRAPPERS ================================

# Wrapper for calling the base OpenAI API
async def base_api_wrapper(cur_prompt, model):
    res = await model.fn(model, cur_prompt)
    return res

# Internal function making calls to LLM; runs a single LLM query
@provider_diagnostics
async def multi_query_gpt(model, prompt_template, arg_dict, batch_num=None, wait_time=None, debug=False):
    if wait_time is not None:
        if debug:
            print(f"Batch {batch_num}, wait time {wait_time}")
        await asyncio.sleep(wait_time)  # wait asynchronously

    try:
        prompt = prompt_template.format(**arg_dict)  # fill in the template once; a bad template won't fix itself
    except Exception as error:
        print("Warning: could not fill in prompt template; skipping this query")
        return None, None  # result, tokens

    max_attempts = max(1, getattr(model, "max_attempts", DEFAULT_MAX_ATTEMPTS))  # always try at least once
    for attempt in range(max_attempts):
        try:
            return await base_api_wrapper(prompt, model)  # success: return (result, tokens)
        except ExecutionCancelled:
            raise
        except Exception as error:
            is_last_attempt = attempt == max_attempts - 1  # no tries left after this one
            if is_last_attempt or not is_retryable(error):
                print(f"Warning: LLM call failed after {attempt + 1} attempt(s). {safe_message(error)} Returning no result.")
                return None, None  # result, tokens
            await asyncio.sleep(backoff_delay(attempt))  # wait longer before each retry


# Run multiple LLM queries
async def multi_query_gpt_wrapper(prompt_template, arg_dicts, model, batch_num=None, batched=True, debug=False):
    if debug:
        print("model_name", model.name)
    
    rate_limit = model.rate_limit
    if (not batched) or (rate_limit is None):
        # Non-batched version
        tasks = [multi_query_gpt(model, prompt_template, args) for args in arg_dicts]
    else:
        # Batched version: at most n_requests requests start in each wait_time_secs window
        n_requests, wait_time_secs = rate_limit
        offset = (batch_num or 0) * len(arg_dicts)  # requests from earlier concepts go first (assumes every concept has the same number of requests)
        tasks = []
        for i, args in enumerate(arg_dicts):
            slot = (offset + i) // n_requests  # which window this request belongs to
            wait_time = wait_time_secs * slot  # how long to wait before starting it
            if debug:
                wait_time = 0 # Debug mode
            tasks.append(multi_query_gpt(model, prompt_template, arg_dict=args, batch_num=batch_num, wait_time=wait_time))


    res_full = await asyncio.gather(*tasks)

    # Unpack results into the text and token counts
    res_text, tokens_list = list(zip(*res_full))
    in_tokens = np.sum([tokens[0] for tokens in tokens_list if tokens is not None])
    out_tokens = np.sum([tokens[1] for tokens in tokens_list if tokens is not None])
    tokens = (in_tokens, out_tokens)
    return res_text, tokens

@safe_errors()
def get_embeddings(embed_model, text_vals):
    # Gets text embeddings
    # replace newlines, which can negatively affect performance.
    text_vals_mod = [text.replace("\n", " ") for text in text_vals]

    if embed_model.batch_size is not None:
        # Run batched version and avoid hitting maximum embedding batch size.
        num_texts = len(text_vals_mod)
        batch_size = embed_model.batch_size
        batched_text_vals = np.array_split(text_vals_mod, np.arange(
            batch_size, num_texts, batch_size))
        embeddings = []
        token_counts = []
        for batch_text_vals in batched_text_vals:
            batch_embeddings, tokens = embed_model.fn(embed_model, batch_text_vals)
            embeddings += batch_embeddings
            token_counts.append(tokens)
    else:
        # Run non-batched version
        embeddings = []
        token_counts = []
        for text_val in text_vals_mod:
            embedding, tokens = embed_model.fn(embed_model, text_val)
            embeddings.append(embedding)
            token_counts.append(tokens)
    
    tokens = np.sum([count for count in token_counts if count is not None])
    return np.array(embeddings), tokens
