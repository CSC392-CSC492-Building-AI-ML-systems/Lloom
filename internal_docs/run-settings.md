# Run Settings API and deletion behavior

W6 adds run metadata management without changing the existing draft configuration API.

## API contracts

### Rename

`PATCH /runs/{run_id}/metadata`

Request body:

```json
{"name": "A descriptive run name"}
```

The name is trimmed and must not be empty. Additional fields are rejected. A successful response uses the existing run response shape. The operation can rename Draft, Pending, Running, Completed, Failed, or Cancelled runs and changes only `runs.name` and the existing `runs.updated_at` timestamp. An inaccessible run returns 404; invalid input returns 422.

The configuration editor continues to use `PATCH /runs/{run_id}`. It may update only a Draft's analysis configuration and estimate. It retains the currently persisted run name, so a configuration form opened before a rename cannot restore an older name.

### Delete

`DELETE /runs/{run_id}` returns 204 when deletion succeeds, 404 for an inaccessible or missing run, and 409 if the run or any associated job is Pending or Running. A caller should open the existing Progress page and wait or request cancellation after a 409.

Deletion takes SQLite's `BEGIN IMMEDIATE` write lock before checking ownership or execution state. It removes the run's job history and then its run row inside the same transaction. The serialized session and saved results are held in the run row and are removed with it. A failed operation rolls the transaction back. Projects, datasets, other runs, users, sessions, and model settings are preserved. When the deleted run was the dataset's final reference, the existing dataset deletion endpoint can subsequently remove that dataset.

Run start/retry claims the run and inserts its Pending job transactionally. Cancellation also takes the immediate write lock before reading the run and job. These operations serialize with run deletion: a start/cancel that wins first is observed by deletion, while a deletion that wins first makes a later operation return 404. Draft edits recalculate outside the write lock but recheck ownership and status under the lock before persisting. Project and dataset deletion use the same SQLite serialization mechanism.

Workers save session data and execution costs in the transaction that records a terminal job/run status; they perform no further database writes after that commit. Queued jobs cancelled before worker start return without writing. Thus, after a terminal status is visible, run deletion cannot race with a later worker result write.

## Duplicate as Draft

The web interface duplicates a run through the existing `POST /projects/{project_id}/runs` endpoint. It submits only the dataset and supported analysis configuration fields, with a new name ending in ` (Copy)`. The normal draft builder creates a new run identity and session and recalculates estimates using the current owner's model settings. Jobs, recorded model, actual costs, generated concepts, scores, execution status, and completed results are not copied. The new run remains Draft and is never started automatically. Estimates may differ from the source run.

## Retention limits

Run deletion removes data from the live SQLite database. It does not guarantee forensic erasure from SQLite pages that have been freed, WAL files, filesystem snapshots, or previously created backups. Backups that contain the deleted run continue to retain it until those backup copies expire or are explicitly removed under the applicable backup policy.
