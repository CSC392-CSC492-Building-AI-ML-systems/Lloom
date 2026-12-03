import asyncio
import io
import json
import sqlite3
from typing import Any
from uuid import uuid4

import pandas as pd
from fastapi import APIRouter, HTTPException, Request, status, Depends
from pydantic import BaseModel, ConfigDict
from text_lloom.errors import SafeExecutionError
from text_lloom.workbench import lloom

from app.db import (
    create_run,
    get_dataset,
    get_latest_job,
    get_project,
    get_run,
    get_owned_project,
    get_owned_run,
    list_runs_for_project,
    transaction,
    update_run_config,
    update_run_draft,
    run_has_active_work,
    delete_run_records,
)
from app.jobs import JobAdmissionRejected, RunNotStartable, job_response, now
from app.settings import OPENAI_URL, close_models, read_configuration
from app.auth import require_authenticated
from app.limits import rate_limited

router = APIRouter(tags=["runs"])

# The synthesis rounds the frontend offers
SYNTHESIS_ROUNDS = (1, 2, 3)

# Largest whole number JavaScript's Number.isSafeInteger accepts
MAX_SAFE_INTEGER = 2**53 - 1

# F6: a run with more failed scores than this fails, instead of showing mostly "Unscored" results
MAX_FAILED_SHARE = 0.5


# Share of the active concepts' scores that failed (NaN: no usable LLM answer)
def failed_share(session) -> float:
    scores = [df["score"] for c_id, df in session.results.items() if session.concepts[c_id].active]
    return float(pd.concat(scores).isna().mean()) if scores else 1.0


# The frontend's RunConfiguration, plus an optional run name.
# targetConcepts comes from a text field, so it may be a string ("8").
class RunRequest(BaseModel):
    datasetId: str
    textColumn: str
    documentIdColumn: str
    targetConcepts: str | int
    seedPhrase: str
    synthesisRounds: int
    automaticReview: bool
    name: str | None = None


class RunMetadataUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str


# targetConcepts as a positive whole number, or None if it isn't one
def target_concepts(value: str | int, minimum: int = 1, maximum: int = 20) -> int | None:
    try:
        number = float(str(value).strip())
    except ValueError:
        return None
    if not number.is_integer() or not minimum <= number <= maximum:
        return None
    return int(number)


# Same rules and messages as validateConfiguration in the frontend's run-configuration.ts
def validate_configuration(config: RunRequest, dataset: sqlite3.Row | None, limits=None) -> dict[str, str]:
    if limits is None:
        from app.limits import ResourceLimits

        limits = ResourceLimits.from_env()
    errors = {}
    columns = json.loads(dataset["columns_json"]) if dataset else []
    text_columns = json.loads(dataset["text_columns_json"]) if dataset else []

    if dataset is None:
        errors["datasetId"] = "Select a dataset."
    if config.textColumn not in text_columns:
        errors["textColumn"] = "Select a text column from this dataset."
    if config.documentIdColumn and config.documentIdColumn not in columns:
        errors["documentIdColumn"] = "Select an ID column from this dataset."
    if target_concepts(config.targetConcepts, limits.target_concepts_min, limits.target_concepts_max) is None:
        errors["targetConcepts"] = f"Enter a whole number from {limits.target_concepts_min} to {limits.target_concepts_max}."
    if len(config.seedPhrase) > limits.seed_phrase_chars:
        errors["seedPhrase"] = f"Seed phrase must be {limits.seed_phrase_chars} characters or fewer."
    if config.synthesisRounds not in SYNTHESIS_ROUNDS:
        errors["synthesisRounds"] = "Select an available number of rounds."
    return errors


def validate_analysis_text(config: RunRequest, df: pd.DataFrame, limits) -> dict[str, str]:
    """Reject analysis over configured limits while leaving stored datasets intact."""
    errors = {}
    if len(df) > limits.dataset_rows:
        errors["datasetId"] = f"This dataset has more than {limits.dataset_rows:,} rows. It remains available, but new analyses require a smaller dataset."
    if len(df.columns) > limits.dataset_columns:
        errors["datasetId"] = f"This dataset has more than {limits.dataset_columns} columns. It remains available, but new analyses require fewer columns."
    if config.textColumn not in df.columns:
        return errors
    total_bytes = 0
    for row_number, value in enumerate(df[config.textColumn], start=1):
        if pd.isna(value):
            continue
        text = str(value)
        if len(text) > limits.document_chars:
            errors["textColumn"] = (
                f"Document text in row {row_number:,} exceeds {limits.document_chars:,} characters. "
                "Edit the source dataset and upload it again; LLooM does not truncate documents."
            )
            break
        total_bytes += len(text.encode("utf-8"))
        if total_bytes > limits.dataset_text_bytes:
            maximum = limits.dataset_text_bytes
            label = f"{maximum / (1024 * 1024):g} MiB" if maximum >= 1024 * 1024 else f"{maximum:,} bytes"
            errors["textColumn"] = (
                f"The selected text column exceeds the configured {label} analysis text limit. "
                "Choose a smaller dataset or a different text column."
            )
            break
    return errors



#F4 backend fix,

# Check rows, which validate_configuration can't see. 
# Runs before build_draft, so a bad dataset is rejected before any paid call.
def validate_rows(config: RunRequest, df: pd.DataFrame) -> dict[str, str]:
    id_col = config.documentIdColumn
    if not id_col: 
        return {}
    if id_col == config.textColumn:
        return {"documentIdColumn":"Choose an ID column that is different from the text column."}
    # validate_configuration takes care of col DNE error
    if id_col not in df.columns:
        return {}
    ids = df[id_col]
    normalized_ids = ids.astype(str).str.strip()
    if (ids.isna().any() or (normalized_ids == "").any() or normalized_ids.duplicated().any()):
        return {"documentIdColumn":"Every row needs its own ID. This column has missing or repeated values."}
    return {}





# The dataset, or None if it doesn't exist or belongs to another project
def project_dataset(connection, project_id: str, dataset_id: str) -> sqlite3.Row | None:
    dataset = get_dataset(connection, dataset_id)
    if dataset is None or dataset["project_id"] != project_id:
        return None
    return dataset


# Reads the stored file back into the table B3 parsed at upload
def read_dataset(dataset: sqlite3.Row) -> pd.DataFrame:
    if dataset["format"] == "CSV":
        return pd.read_csv(io.BytesIO(dataset["file_blob"]))
    return pd.read_json(io.BytesIO(dataset["file_blob"]))


# Doc IDs are always strings (decision 7). With no ID column, lloom_id ("0", "1", ...) is added.
def prepare_df(df: pd.DataFrame, id_col: str) -> tuple[pd.DataFrame, str]:
    if not id_col:
        id_col = "lloom_id"
        df[id_col] = range(len(df))
    df[id_col] = df[id_col].astype(str)
    return df, id_col


# The gen() arguments that come from the configuration. B7 calls this on the stored config.
def params_for_run(config: dict[str, Any]) -> dict[str, Any]:
    return {
        "seed": config["seedPhrase"] or None,
        "n_synth": config["synthesisRounds"],
        "auto_review": config["automaticReview"],
    }


# Builds the session and estimates the whole run: generate, then score every concept (B7).
# Returns the columns a draft stores.
def build_draft(config: RunRequest, dataset: sqlite3.Row, models: dict) -> dict[str, Any]:
    n_concepts = target_concepts(config.targetConcepts)
    df, id_col = prepare_df(read_dataset(dataset), config.documentIdColumn)
    session = lloom(df=df, text_col=config.textColumn, id_col=id_col, **models)
    params = session.auto_suggest_parameters(target_n_concepts=n_concepts)
    return {
        "config": config.model_dump(exclude={"name"}),
        "params": params,
        "generation_estimate": session.estimate_gen_cost(params),
        # B7 scores with score()'s default batch_size=1
        "score_estimate": session.estimate_score_cost(n_concepts=n_concepts, batch_size=1),
        "session_pickle": session.get_pkl_str(),
    }


# Construct and close backend-owned clients in the same event loop. Injected
# factories retain ownership, just as they do in the background worker.
async def request_draft(config: RunRequest, dataset: sqlite3.Row, request: Request, user: dict | None = None) -> dict[str, Any]:
    models = request.app.state.get_models() if user is None else request.app.state.get_models_for_user(user)
    try:
        return build_draft(config, dataset, models)
    finally:
        if request.app.state.owns_models:
            await close_models(models)


def admitted_request_draft(config: RunRequest, dataset: sqlite3.Row, request: Request, user: dict) -> dict[str, Any]:
    semaphore = request.app.state.draft_semaphore
    if not semaphore.acquire(blocking=False):
        raise HTTPException(429, "Another draft estimate is being processed. Wait and try again.", headers={"Retry-After": "30"})
    try:
        return asyncio.run(request_draft(config, dataset, request, user))
    finally:
        semaphore.release()


# The frontend's RunCosts, in US dollars. Both are None without a priced estimate:
# a model with no price records a cost of 0. actualCost is written by the worker (jobs.py).
def run_costs(run: sqlite3.Row) -> dict[str, float | None]:
    generation = json.loads(run["generation_estimate_json"] or "null")
    score = json.loads(run["score_estimate_json"] or "null")
    if not (generation and score and generation["available"] and score["available"]):
        return {"estimatedCost": None, "actualCost": None}
    return {
        "estimatedCost": generation["total"] + score["total"],
        # Every attempt's spend, failed and cancelled ones included (recorded by the worker)
        "actualCost": run["cost_so_far"] if run["status"] in ("Completed", "Failed", "Cancelled") else None,
    }


# The run shape the frontend reads (POST, PATCH and GET all return it)
def run_response(connection, run: sqlite3.Row) -> dict[str, Any]:
    config = json.loads(run["config_json"])
    job = get_latest_job(connection, run["id"])
    return {
        "id": run["id"],
        "name": run["name"],
        "projectId": run["project_id"],
        "datasetId": run["dataset_id"],
        "created": run["created_at"],
        "status": run["status"],
        "configuration": config,
        **run_costs(run),
        # Recorded by B7 when the run starts
        "model": config.get("model"),
        "latestJob": job_response(job) if job else None,
    }


@router.post("/projects/{project_id}/runs", status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limited("draft"))])
def create_draft_run(project_id: str, body: RunRequest, request: Request, user: dict = Depends(require_authenticated)):
    limits = request.app.state.resource_limits
    if body.name is not None and len(body.name.strip()) > limits.name_chars:
        raise HTTPException(422, {"name": f"Run name must be {limits.name_chars} characters or fewer."})
    with transaction(request.app.state.db_path) as connection:
        if get_owned_project(connection, project_id, user["id"]) is None:
            raise HTTPException(404, "Project not found.")

        dataset = project_dataset(connection, project_id, body.datasetId)
        errors = validate_configuration(body, dataset, limits)

        # wiring in F4 backend fix, with new func
        if not errors:
            dataset_frame = read_dataset(dataset)
            errors = validate_rows(body, dataset_frame)
            if not errors:
                errors = validate_analysis_text(body, dataset_frame, limits)

        if errors:
            raise HTTPException(422, errors)

        draft = admitted_request_draft(body, dataset, request, user)
        # Provider-backed estimation can take time. Revalidate after it completes
        # while holding SQLite's write lock, so a project deleted in the meantime
        # cannot produce an orphan run or an unhandled foreign-key error.
        connection.execute("BEGIN IMMEDIATE")
        if get_owned_project(connection, project_id, user["id"]) is None:
            raise HTTPException(404, "Project not found.")
        dataset = project_dataset(connection, project_id, body.datasetId)
        if dataset is None:
            raise HTTPException(404, "Dataset not found.")
        n = len(list_runs_for_project(connection, project_id)) + 1
        run_id = uuid4().hex
        time = now()
        create_run(
            connection,
            run_id=run_id,
            project_id=project_id,
            dataset_id=dataset["id"],
            name=body.name or f"Run {n} — {dataset['name']}",
            status="Draft",
            created_at=time,
            updated_at=time,
            **draft,
        )
        run = run_response(connection, get_run(connection, run_id))
    return run


@router.patch("/runs/{run_id}")
def update_draft_run(run_id: str, body: RunRequest, request: Request, user: dict = Depends(require_authenticated)):
    limits = request.app.state.resource_limits
    if body.name is not None and len(body.name.strip()) > limits.name_chars:
        raise HTTPException(422, {"name": f"Run name must be {limits.name_chars} characters or fewer."})
    with transaction(request.app.state.db_path) as connection:
        run = get_owned_run(connection, run_id, user["id"])
        if run is None:
            raise HTTPException(404, "Run not found.")
        if run["status"] != "Draft":
            raise HTTPException(409, "Only a Draft run can be edited.")

        dataset = project_dataset(connection, run["project_id"], body.datasetId)
        errors = validate_configuration(body, dataset, limits)

        # validate config for F4 fix
        # wiring in F4 backend fix, with new func
        if not errors:
            dataset_frame = read_dataset(dataset)
            errors = validate_rows(body, dataset_frame)
            if not errors:
                errors = validate_analysis_text(body, dataset_frame, limits)



        if errors:
            raise HTTPException(422, errors)

        draft = admitted_request_draft(body, dataset, request, user)
        # As above, estimation may outlive a concurrent project deletion. Lock,
        # recheck ownership/status, and only then persist the new draft values.
        connection.execute("BEGIN IMMEDIATE")
        run = get_owned_run(connection, run_id, user["id"])
        if run is None:
            raise HTTPException(404, "Run not found.")
        if run["status"] != "Draft":
            raise HTTPException(409, "Only a Draft run can be edited.")
        dataset = project_dataset(connection, run["project_id"], body.datasetId)
        if dataset is None:
            raise HTTPException(404, "Dataset not found.")
        update_run_draft(
            connection,
            run_id=run_id,
            dataset_id=dataset["id"],
            # Name is managed by the metadata endpoint. A stale configuration
            # editor must never overwrite a more recent rename.
            name=run["name"],
            updated_at=now(),
            **draft,
        )
        run = run_response(connection, get_run(connection, run_id))
    return run


@router.patch("/runs/{run_id}/metadata")
def update_run_metadata(run_id: str, body: RunMetadataUpdate, request: Request, user: dict = Depends(require_authenticated)):
    name = body.name.strip()
    if len(name) > request.app.state.resource_limits.name_chars:
        raise HTTPException(422, {"name": f"Run name must be {request.app.state.resource_limits.name_chars} characters or fewer."})
    if not name:
        raise HTTPException(422, {"name": "Enter a run name."})
    with transaction(request.app.state.db_path, immediate=True) as connection:
        run = get_owned_run(connection, run_id, user["id"])
        if run is None:
            raise HTTPException(404, "Run not found.")
        connection.execute("UPDATE runs SET name=?, updated_at=? WHERE id=?", (name, now(), run_id))
        result = run_response(connection, get_run(connection, run_id))
    return result


@router.delete("/runs/{run_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_run(run_id: str, request: Request, user: dict = Depends(require_authenticated)):
    with transaction(request.app.state.db_path, immediate=True) as connection:
        run = get_owned_run(connection, run_id, user["id"])
        if run is None:
            raise HTTPException(404, "Run not found.")
        if run_has_active_work(connection, run_id):
            raise HTTPException(409, "An active run cannot be deleted. Open Progress to check or cancel it.")
        delete_run_records(connection, run_id)


# What a run records about its models, in the shape the progress page reads
# ({ provider, model }). One chat model for distill, synthesize and score is
# reported by name; a mix of them is B4's "default". The provider comes from the
# address the job's models really talk to: anything but OpenAI (ex: Ollama through
# LLM_BASE_URL) is "other", as in GET /settings/models.
def model_used(session) -> dict[str, str]:
    names = {session.distill_model.name, session.synth_model.name, session.score_model.name}
    provider = "openai" if str(session.synth_model.client.base_url) == OPENAI_URL else "other"
    return {"provider": provider, "model": names.pop() if len(names) == 1 else "default"}


# Starts a Draft run, or retries a Failed or Cancelled one from the beginning
# (the session is only saved when a job succeeds, so it is still the draft's).
# The job generates the concepts, then scores every one of them.
@router.post("/runs/{run_id}/start", dependencies=[Depends(rate_limited("start"))])
def start_run(run_id: str, request: Request, user: dict = Depends(require_authenticated)):
    db_path = request.app.state.db_path

    # Resolve ownership and the execution's model settings before creating work.
    # The immutable in-memory snapshot is passed to the worker, never persisted.
    with transaction(db_path) as connection:
        run = get_owned_run(connection, run_id, user["id"])
        if run is None:
            raise HTTPException(404, "Run not found.")
        dataset = project_dataset(connection, run["project_id"], run["dataset_id"])
        if dataset is None:
            raise HTTPException(404, "Dataset not found.")
        config = RunRequest.model_validate(json.loads(run["config_json"]))
        errors = validate_configuration(config, dataset, request.app.state.resource_limits)
        if not errors:
            errors = validate_analysis_text(config, read_dataset(dataset), request.app.state.resource_limits)
        if errors:
            raise HTTPException(422, errors)
        if request.app.state.owns_models:
            model_config = read_configuration(db_path, user, request.app.state.auth_settings)
            if not model_config["api_key"].strip():
                raise HTTPException(400, "Configure your model and API key in Model Settings before starting this run.")
        else:
            model_config = None

    # Runs later, in the worker thread
    async def work(session, progress):
        # Read here, not in the route: by now the run is claimed, so its settings
        # can no longer be edited
        with transaction(db_path) as connection:
            run = get_run(connection, run_id)
            config = json.loads(run["config_json"])
            # Recorded now, so changing the settings later doesn't change
            # what this run shows
            config["model"] = model_used(session)
            update_run_config(connection, run_id=run_id, config=config, updated_at=now())

        # debug=False: otherwise LLooM stops to ask "Proceed? (y/n)"
        await session.gen(
            params=json.loads(run["params_json"]),
            **params_for_run(config),
            debug=False,
            progress=progress,
        )
        # Otherwise LLooM's score() raises its notebook message, shown as the generic error
        if not session.concepts:
            raise SafeExecutionError("no_concepts")
        # Generation makes about (clusters x per-cluster) concepts, often far more than the
        # target. Keep the best `target` (LLooM's select_auto) and score only those, so the
        # run matches the setting and the estimate, which assumes `target` concepts.
        n_concepts = target_concepts(config["targetConcepts"])
        if n_concepts is not None and len(session.concepts) > n_concepts:
            # select_auto only turns concepts on, so start from none active
            for concept in session.concepts.values():
                concept.active = False
            await session.select_auto(n_concepts)
            await session.score(debug=False, progress=progress)
        else:
            await session.score(score_all=True, debug=False, progress=progress)
        if failed_share(session) > MAX_FAILED_SHARE:
            raise SafeExecutionError("scores_failed")

    try:
        job_id = request.app.state.job_manager.submit(run_id, work, model_config)
    except RunNotStartable as error:
        raise HTTPException(409, str(error)) from error
    except JobAdmissionRejected as error:
        raise HTTPException(429, str(error), headers={"Retry-After": "30"}) from error
    except ValueError as error:
        raise HTTPException(404, "Run not found.") from error
    return {"jobId": job_id}


@router.get("/runs/{run_id}")
def read_run(run_id: str, request: Request, user: dict = Depends(require_authenticated)):
    with transaction(request.app.state.db_path) as connection:
        run = get_owned_run(connection, run_id, user["id"])
        if run is None:
            raise HTTPException(404, "Run not found.")
        response = run_response(connection, run)
    return response
