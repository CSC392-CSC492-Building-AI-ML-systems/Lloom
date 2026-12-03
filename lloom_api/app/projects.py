from __future__ import annotations
import io
import json
import csv
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Any
from uuid import uuid4
import pandas as pd
from fastapi import (
    APIRouter,
    File, 
    Form, 
    HTTPException, 
    Request,
    UploadFile, 
    status,
    Depends,
)
from pydantic import BaseModel, ConfigDict
from app.auth import require_authenticated
from app.limits import rate_limited

from app.db import (
    create_dataset,
    create_project,
    get_project,
    list_datasets_for_project,
    list_projects,
    list_projects_for_user,
    get_owned_project,
    get_dataset,
    dataset_is_referenced_by_run,
    delete_dataset,
    project_has_active_work,
    delete_project_records,
    list_runs_for_project,
    transaction,
    update_project_metadata,
    update_project_last_opened,
    user_exists,
)
from app.runs import run_costs



# Creates a collection of routes, where every route you add,
# gets projects prefix and is placed under the projects heading in the API docs
router = APIRouter(prefix="/projects", tags=["projects"])


class ProjectMetadataUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    description: str = ""

# returns current time as a string
def time_now() -> str:
    return datetime.now(timezone.utc).isoformat()


# checks uploaded files usability, then takes the file and returns a tuple.
# Tuple in the format of (file type label, the raw bytes, the parsed table).
def upload_name(upload: UploadFile) -> str:
    name = Path(upload.filename or "dataset").name
    return "".join(char for char in name if char.isprintable())[:120] or "dataset"


async def parse_dataset(upload: UploadFile, limits) -> tuple[str, bytes, pd.DataFrame]:
    # Read in bounded chunks; never call UploadFile.read() without a size.
    content_parts = []
    total = 0
    while chunk := await upload.read(64 * 1024):
        total += len(chunk)
        if total > limits.upload_file_bytes:
            raise HTTPException(
                413,
                f"{upload_name(upload)} exceeds the {limits.upload_file_bytes // (1024 * 1024)} MiB per-file limit. Choose a smaller file.",
            )
        content_parts.append(chunk)
    content = b"".join(content_parts)

    # file empty case
    if not content.strip():
        raise HTTPException(422, f"{upload_name(upload)}: empty file.")

    # Gets name and make sure all cases are accounted for.
    ext = Path(upload_name(upload)).suffix.lower()

    # rejecting unsupported zip file
    if ext == ".zip":
        raise HTTPException(415, f"{upload_name(upload)}: ZIP files are not supported.")

    try:
        # Each file type case

        if ext == ".csv":
            # Count CSV shape before pandas allocates a DataFrame. The bounded
            # byte buffer is scanned without materializing rows or columns.
            with io.TextIOWrapper(io.BytesIO(content), encoding="utf-8-sig", newline="") as source:
                records = csv.reader(source)
                header = next(records, None)
                if header is not None and len(header) > limits.dataset_columns:
                    raise HTTPException(422, f"{upload_name(upload)} has more than {limits.dataset_columns} columns. Remove columns and try again.")
                row_count = 0
                for record in records:
                    if record and any(value for value in record):
                        row_count += 1
                        if row_count > limits.dataset_rows:
                            row_word = "row" if limits.dataset_rows == 1 else "rows"
                            raise HTTPException(422, f"{upload_name(upload)} exceeds the {limits.dataset_rows:,} {row_word} limit. Split or reduce the dataset.")
            dframe = pd.read_csv(io.BytesIO(content))
            file_type = "CSV"

        # Json must be a list, and every item in it must be a dict
        elif ext == ".json":
            records = json.loads(content.decode("utf-8"))

            if not isinstance(records, list) or not all(
                isinstance(record, dict) for record in records
            ):
                raise ValueError("JSON needs to be a list of records.")

            dframe = pd.DataFrame.from_records(records)
            file_type = "JSON"

        else:
            # any other extension, case is accounted for 
            raise HTTPException(
                415,
                f"{upload_name(upload)}: upload a CSV or JSON file.",
            )

    #If any of the fail exception cases have been raised.
    except HTTPException:
        raise 
    except (UnicodeDecodeError, ValueError, csv.Error, pd.errors.EmptyDataError, pd.errors.ParserError) as error:
        raise HTTPException(422, f"{upload_name(upload)}: malformed file.") from error

    # The no rows error case
    if dframe.empty:
        raise HTTPException(422, f"{upload_name(upload)}: no rows found in file.")

    if len(dframe) > limits.dataset_rows:
        raise HTTPException(422, f"{upload_name(upload)} has {len(dframe):,} rows; the limit is {limits.dataset_rows:,}. Split or reduce the dataset.")
    if len(dframe.columns) > limits.dataset_columns:
        raise HTTPException(422, f"{upload_name(upload)} has {len(dframe.columns):,} columns; the limit is {limits.dataset_columns:,}. Remove columns and try again.")

    return file_type, content, dframe


# Converts the Dataset into a Dict that will summarize it  

def dataset_metadata(dframe: pd.DataFrame) -> dict[str, Any]:
    #creates a list of every column name, converted as a string
    columns = [str(column) for column in dframe.columns]

    # Keeping only the column names that panadas except
    text_columns = [
        str(column)
        for column in dframe.columns
        if pd.api.types.is_string_dtype(dframe[column].dtype)
    ]

    #No column passes, exception is raised
    if not text_columns:
        raise HTTPException(422, "Dataset must have at least one text column.")

    # Builds a list of example rows.
    # Each row is a dict mapping column names
    sample_rows = [
        {str(column): str(value) for column, value in row.items()}

        # Turns the first three rows of the table, turning each into a dict.
        for row in dframe.head(3).to_dict(orient="records")
    ]

    # This is the column summary, camelCase keys to be acceptable for the frontend
    return {"columns": columns,"textColumns": text_columns,"rowCount": len(dframe),"sampleRows": sample_rows, }


# Converting the dataset row from the database into client directory 
def serialize_dataset(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "format": row["format"],
        "columns": json.loads(row["columns_json"]),
        "textColumns": json.loads(row["text_columns_json"]),
        "rowCount": row["row_count"],
        "sampleRows": json.loads(row["sample_rows_json"]),
    }


async def prepare_dataset_batch(uploads: list[UploadFile], limits) -> list[dict[str, Any]]:
    """Parse and validate every upload before any database rows are written."""
    if not uploads:
        raise HTTPException(422, "Upload at least one dataset file.")
    if len(uploads) > limits.upload_files:
        raise HTTPException(422, f"Select no more than {limits.upload_files} files per upload request.")

    prepared = []
    for upload in uploads:
        filename = upload_name(upload)
        file_format, contents, dataframe = await parse_dataset(upload, limits)
        try:
            metadata = dataset_metadata(dataframe)
        except HTTPException as error:
            detail = str(error.detail)
            if not detail.startswith(f"{filename}:"):
                detail = f"{filename}: {detail}"
            raise HTTPException(error.status_code, detail) from error
        prepared.append(
            {
                "filename": filename,
                "format": file_format,
                "contents": contents,
                "metadata": metadata,
            }
        )
    return prepared


async def prepare_upload_batch(request: Request, uploads: list[UploadFile]) -> list[dict[str, Any]]:
    semaphore = request.app.state.upload_semaphore
    if not semaphore.acquire(blocking=False):
        raise HTTPException(429, "Another dataset upload is being processed. Wait and try again.", headers={"Retry-After": "30"})
    try:
        return await prepare_dataset_batch(uploads, request.app.state.resource_limits)
    finally:
        semaphore.release()


def insert_dataset_batch(
    connection: sqlite3.Connection,
    *,
    project_id: str,
    prepared: list[dict[str, Any]],
    created_at: str,
) -> list[dict[str, Any]]:
    """Persist a fully validated upload batch in the caller's transaction."""
    datasets = []
    for item in prepared:
        dataset_id = str(uuid4())
        metadata = item["metadata"]
        create_dataset(
            connection,
            dataset_id=dataset_id,
            project_id=project_id,
            name=item["filename"],
            format=item["format"],
            file_blob=item["contents"],
            columns=metadata["columns"],
            text_columns=metadata["textColumns"],
            row_count=metadata["rowCount"],
            sample_rows=metadata["sampleRows"],
            id_column=None,
            created_at=created_at,
        )
        datasets.append(
            {
                "id": dataset_id,
                "name": item["filename"],
                "format": item["format"],
                **metadata,
            }
        )
    return datasets

# Converting the run row from the database into client directory 
def serialize_run(row: sqlite3.Row) -> dict[str, Any]:
    run_response: dict[str, Any] = {
        "id": row["id"],
        "name": row["name"],
        "datasetId": row["dataset_id"],
        "created": row["created_at"],
        "status": row["status"],
        **run_costs(row),
    }
    if row["status"] == "Draft":
        run_response["configuration"] = json.loads(row["config_json"])

    elif row["status"] in {"Pending", "Running", "Failed", "Cancelled"}:
        run_response["temporary"] = True

    elif row["status"] == "Completed":
        # Number of active concepts, saved when the run's job succeeded
        run_response["concepts"] = row["concept_count"] or 0

    return run_response


# Registering the function below as a handler for POST/projects.
# if it succeds , user status will be 201, which means created
@router.post("", status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limited("upload"))])

# Handler function that creates a project with its uploaded datasets.
async def create_project_with_datasets(

    request: Request,
    name: Annotated[str, Form()],

    #Optional text field description, can be used to add proj description.
    description: Annotated[str, Form()] = "",
    # Optional list of uploaded files
    files: Annotated[list[UploadFile] | None, File()] = None,
    user: dict = Depends(require_authenticated),
):
    limits = request.app.state.resource_limits
    if len(name.strip()) > limits.name_chars:
        raise HTTPException(422, f"Project name must be {limits.name_chars} characters or fewer.")
    if not name.strip():
        raise HTTPException(422, "Project name is required.")

    if not files:
        raise HTTPException(422, "Upload at least one dataset file.")

    parsed_files = await prepare_upload_batch(request, files)

    # Logs the timestamp, used to create everything for this request 
    created_at = time_now()
    # generates random id, for new proj as a string
    project_id = str(uuid4())

    # Opened after the files are parsed. One transaction: if any insert fails,
    # the whole project is rolled back
    with transaction(request.app.state.db_path, immediate=True) as connection:
        if not user_exists(connection, user["id"]):
            raise HTTPException(401, "Your session has expired. Sign in again.")
        #Creating the project
        create_project(
            connection,
            project_id=project_id,
            name=name.strip(),
            description=description.strip(),
            created_at=created_at,
            last_opened_at=created_at,
            owner_user_id=user["id"],
        )

        datasets = insert_dataset_batch(
            connection,
            project_id=project_id,
            prepared=parsed_files,
            created_at=created_at,
        )

    # sends back new proj, has empty list of runs, to be populated later
    return {
        "id": project_id,
        "name": name.strip(),
        "description": description.strip(),
        "created": created_at,
        "lastOpened": created_at,
        "datasets": datasets,
        "runs": [],
    }


# Registers below func as a handler for GET /project
@router.get("")

# Get project handler
def get_projects(request: Request, user: dict = Depends(require_authenticated)):
    with transaction(request.app.state.db_path) as connection:
        rows = list_projects_for_user(connection, user["id"])

    return [
        {
            "id": row["id"],
            "name": row["name"],
            "description": row["description"],
            "created": row["created_at"],
            "lastOpened": row["last_opened_at"],
        }
        for row in rows
    ]



# Registers the handler for GET /projects/{project_id}. 
# The part in braces is the URL.
@router.get("/{project_id}")

# Handler that returns one proj, proj id comes from URl
def get_project_by_id(
    project_id: str,
    request: Request,
    user: dict = Depends(require_authenticated),
):  
    with transaction(request.app.state.db_path) as connection:
        # searching for proj via proj id 
        project = get_owned_project(connection, project_id, user["id"])

        # No proj found case
        if project is None:
            raise HTTPException(404, "Project not found.")

        #take current time to use as last opened 
        last_opened = time_now()
        update_project_last_opened(
            connection,
            project_id=project_id,
            last_opened_at=last_opened,
        )

        # gets all dataset of this proj
        datasets = list_datasets_for_project(connection, project_id)
        # gets all run rows of this proj 
        runs = list_runs_for_project(connection, project_id)

    return {
        "id": project["id"],
        "name": project["name"],
        "description": project["description"],
        "created": project["created_at"],
        "lastOpened": last_opened,
        "datasets": [serialize_dataset(dataset) for dataset in datasets],
        "runs": [serialize_run(run) for run in runs],
    }


@router.patch("/{project_id}")
def patch_project(
    project_id: str,
    body: ProjectMetadataUpdate,
    request: Request,
    user: dict = Depends(require_authenticated),
):
    name = body.name.strip()
    description = body.description.strip()
    if not name:
        raise HTTPException(422, "Project name is required.")
    if len(name) > request.app.state.resource_limits.name_chars:
        raise HTTPException(422, {"name": f"Project name must be {request.app.state.resource_limits.name_chars} characters or fewer."})

    # Serialize metadata edits with deletion. Ownership is checked after acquiring
    # the write lock, so a concurrent delete cannot turn this into an orphaned write.
    with transaction(request.app.state.db_path, immediate=True) as connection:
        project = get_owned_project(connection, project_id, user["id"])
        if project is None:
            raise HTTPException(404, "Project not found.")
        update_project_metadata(
            connection,
            project_id=project_id,
            name=name,
            description=description,
        )
        updated = get_owned_project(connection, project_id, user["id"])

    return {
        "id": updated["id"],
        "name": updated["name"],
        "description": updated["description"],
        "created": updated["created_at"],
        "lastOpened": updated["last_opened_at"],
    }


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_project(
    project_id: str,
    request: Request,
    user: dict = Depends(require_authenticated),
):
    # BEGIN IMMEDIATE serializes this check with JobManager.submit's run claim and
    # job insert: either deletion wins and submit sees no run, or submit wins and
    # this request sees Pending/Running work and returns 409.
    with transaction(request.app.state.db_path, immediate=True) as connection:
        project = get_owned_project(connection, project_id, user["id"])
        if project is None:
            raise HTTPException(404, "Project not found.")
        if project_has_active_work(connection, project_id):
            raise HTTPException(
                409,
                "This project has an active run. Cancel it or wait for it to finish before deleting the project.",
            )
        delete_project_records(connection, project_id)
    return None


@router.post("/{project_id}/datasets", status_code=status.HTTP_201_CREATED, dependencies=[Depends(rate_limited("upload"))])
async def add_project_datasets(
    project_id: str,
    request: Request,
    files: Annotated[list[UploadFile] | None, File()] = None,
    user: dict = Depends(require_authenticated),
):
    # Reject inaccessible project IDs before parsing; recheck under the write lock
    # after parsing to serialize the insert against project deletion.
    with transaction(request.app.state.db_path) as connection:
        if get_owned_project(connection, project_id, user["id"]) is None:
            raise HTTPException(404, "Project not found.")

    prepared = await prepare_upload_batch(request, files or [])
    created_at = time_now()
    with transaction(request.app.state.db_path, immediate=True) as connection:
        if get_owned_project(connection, project_id, user["id"]) is None:
            raise HTTPException(404, "Project not found.")
        datasets = insert_dataset_batch(
            connection,
            project_id=project_id,
            prepared=prepared,
            created_at=created_at,
        )
    return {"datasets": datasets}


@router.delete(
    "/{project_id}/datasets/{dataset_id}", status_code=status.HTTP_204_NO_CONTENT
)
def remove_project_dataset(
    project_id: str,
    dataset_id: str,
    request: Request,
    user: dict = Depends(require_authenticated),
):
    # Project deletion and draft persistence use the same SQLite write lock.
    # The reference check and delete therefore cannot race a new run association.
    with transaction(request.app.state.db_path, immediate=True) as connection:
        if get_owned_project(connection, project_id, user["id"]) is None:
            raise HTTPException(404, "Project not found.")
        dataset = get_dataset(connection, dataset_id)
        if dataset is None or dataset["project_id"] != project_id:
            raise HTTPException(404, "Dataset not found.")
        if dataset_is_referenced_by_run(connection, dataset_id):
            raise HTTPException(
                409,
                "This dataset is used by an existing run and cannot be deleted.",
            )
        delete_dataset(connection, project_id=project_id, dataset_id=dataset_id)
    return None
