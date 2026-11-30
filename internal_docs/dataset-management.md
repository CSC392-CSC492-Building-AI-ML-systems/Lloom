# Dataset Management API

These routes operate on datasets in a project owned by the authenticated user. They require the normal LLooM session, matching application Origin, and session-bound CSRF cookie. Inaccessible projects and datasets return `404`.

## Add datasets

`POST /projects/{project_id}/datasets` accepts `multipart/form-data` with one or more repeated `files` fields. CSV and JSON use the same server parsing and metadata validation as project creation. The complete batch is parsed and validated before any row is inserted; insertion then commits as one SQLite transaction. Original file bytes, dataset metadata, and sample rows are retained. Dataset UUIDs are authoritative, so duplicate filenames are allowed.

Success returns `201`:

```json
{
  "datasets": [
    {
      "id": "dataset-uuid",
      "name": "reviews.csv",
      "format": "CSV",
      "columns": ["id", "text"],
      "textColumns": ["text"],
      "rowCount": 1,
      "sampleRows": [{"id": "1", "text": "Example"}]
    }
  ]
}
```

Unsupported formats return `415`; malformed or invalid content returns `422`. Validation details include the filename when it identifies the failing file. A rejected batch leaves the project and all existing datasets/runs/results unchanged.

## Delete a dataset

`DELETE /projects/{project_id}/datasets/{dataset_id}` returns `204` when deletion succeeds. It returns `404` for missing, foreign, or cross-project resources. It returns `409` whenever any run references the dataset, including Draft, Pending, Running, Completed, Failed, or Cancelled runs. Runs and results are never cascaded or deleted by this endpoint.

The route acquires SQLite's `BEGIN IMMEDIATE` lock before checking ownership and run references. Dataset upload rechecks project ownership under the same write lock after parsing. Draft create/update recheck dataset associations under that lock after estimation. These checks serialize dataset changes against project deletion and run association writes.

Dataset bytes are stored in SQLite. Successful deletion removes the dataset row from the live database; it does not guarantee forensic erasure of freed SQLite pages or historical database backups.
