# B10: a run's results for the concept explorer, and its export download
import json
from typing import Any, Literal

import pandas as pd
from fastapi import APIRouter, HTTPException, Request, Response, Depends
from text_lloom.concept_induction import get_groupings

from app.db import get_owned_run, transaction
from app.jobs import load_session
from app.auth import require_authenticated

router = APIRouter(prefix="/runs", tags=["results"])

# A column with more distinct values than this (and not numeric) is free text: no grouping
MAX_CATEGORIES = 10
MAX_NUMERIC_BINS = 5


# The run's saved session, without models (nothing here calls an LLM).
# 404 for an unknown run, 409 for one that hasn't Completed. Checks the status, not the
# pickle: a Draft (and a Failed or Cancelled retry) also has one, its unscored session.
def saved_session(request: Request, run_id: str, user: dict):
    with transaction(request.app.state.db_path) as connection:
        run = get_owned_run(connection, run_id, user["id"])
        if run is None:
            raise HTTPException(404, "Run not found.")
        if run["status"] != "Completed" or run["session_pickle"] is None:
            raise HTTPException(409, "This run has no results yet.")
        return run, load_session(connection, run_id, None)


# A score df row -> the frontend's ConceptScore. A failed score (NaN) is null, never 0.
def score_record(concept_id: str, row) -> dict[str, Any]:
    highlight = row["highlight"]
    return {
        "conceptId": concept_id,
        "documentId": str(row["doc_id"]),
        "score": None if pd.isna(row["score"]) else float(row["score"]),
        "rationale": row["rationale"] if isinstance(row["rationale"], str) else "",
        "evidence": [highlight] if isinstance(highlight, str) and highlight else [],
    }


# One column's slices for the matrix's "Group by" dropdown, from LLooM's get_groupings.
# Returns None for a column that shouldn't be grouped.
def grouping(df: pd.DataFrame, column: str) -> dict[str, Any] | None:
    values = df[column]
    numeric = pd.api.types.is_numeric_dtype(values) and not pd.api.types.is_bool_dtype(values)
    if not numeric and values.nunique() > MAX_CATEGORIES:
        return None
    try:
        groups = get_groupings(df, column, MAX_NUMERIC_BINS, None)
    except (ValueError, TypeError):
        return None  # a type get_groupings can't slice (e.g. mixed or boolean)

    slices = []
    for label, group in groups.items():
        # The slice function's arguments: [] or [nan] for missing values,
        # [left, right] for a numeric bin, [value] for a category
        args = group["args"]
        if not args or pd.isna(args[0]):
            slices.append({"id": f"{column}:missing", "label": "Missing", "kind": "missing", "columnId": column})
        elif len(args) == 2:
            left, right = float(args[0]), float(args[1])
            slices.append({"id": f"{column}:{label}", "label": f"({left}, {right}]", "kind": "numeric",
                           "columnId": column, "lowerExclusive": left, "upperInclusive": right})
        else:
            slices.append({"id": f"{column}:{label}", "label": label, "kind": "category",
                           "columnId": column, "value": str(args[0])})
    return {"id": column, "label": column, "slices": slices}


@router.get("/{run_id}/results")
def get_results(run_id: str, request: Request, user: dict = Depends(require_authenticated)):
    run, session = saved_session(request, run_id, user)
    df = session.in_df
    text_col, id_col = session.doc_col, session.doc_id_col
    other_cols = [c for c in df.columns if c not in (text_col, id_col)]
    active = [c for c in session.concepts.values() if c.active]

    # to_json sends NaN as null and numpy numbers as plain JSON numbers

    # F3 fix, fail case fix: table with no col gives "[]", soe ach doc gets "{}"
    metadata = json.loads(df[other_cols].to_json(orient="records")) if other_cols else [{} for _ in range(len(df))]
    documents = [
        {"id": str(doc_id), "text": str(text), "metadata": meta}
        for doc_id, text, meta in zip(df[id_col], df[text_col], metadata)
    ]

    # From session.results, not get_score_df(): that one escapes unicode ("café" -> "caf\xe9")
    # and raises when nothing is scored yet
    scores = [
        score_record(c.id, row)
        for c in active if c.id in session.results
        for _, row in session.results[c.id].iterrows()
    ]

    return {
        "projectId": run["project_id"],
        "runId": run["id"],
        "datasetId": run["dataset_id"],
        "textColumn": text_col,
        "matchThreshold": 1,
        "concepts": [
            {
                "id": c.id,
                "name": c.name,
                "description": c.summary or "",  # only set when the concept matched something
                "inclusionCriteria": c.prompt,
                "exampleDocumentIds": [str(i) for i in c.example_ids],
            }
            for c in active
        ],
        "documents": documents,
        "scores": scores,
        "groupings": [g for g in (grouping(df, c) for c in other_cols) if g is not None],
    }


# Low priority: no page has an export button yet
@router.get("/{run_id}/export")
def export(run_id: str, request: Request, format: Literal["csv", "json"] = "csv", user: dict = Depends(require_authenticated)):
    _, session = saved_session(request, run_id, user)
    if format == "csv":
        content, media_type = session.export_df().to_csv(index=False), "text/csv"
    else:
        content, media_type = session.export_json(), "application/json"
    return Response(content, media_type=media_type,
                    headers={"Content-Disposition": f'attachment; filename="run-{run_id}.{format}"'})
