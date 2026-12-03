import asyncio
import logging
import inspect
import pickle
import uuid
from collections.abc import Awaitable, Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any
from fastapi import HTTPException
from text_lloom.errors import ExecutionCancelled, failure_category, provider_diagnostics, safe_message, stored_error

from app.db import (
    claim_run,
    create_job,
    get_job,
    get_run,
    get_project_owner_for_run,
    is_cancel_requested,
    request_job_cancel,
    start_job,
    transaction,
    update_job_progress,
    update_run_state,
    update_run_status,
)

logger = logging.getLogger(__name__)

# What a job runs: an async function that gets the session and a progress callback
# progress(step, done, total) is what LLooM's gen() and score() call
Progress = Callable[[str, int, int], None]
Work = Callable[[Any, Progress], Awaitable[None]]


# LLooM reports its own step names. The frontend shows five stages, so each
# step is mapped to one of them. An unknown step is shown as it is.
STAGES = {
    "Distill-filter": "Distill",
    "Distill-summarize": "Distill",
    "Cluster": "Cluster",
    "Synthesize": "Synthesize",
    "Review": "Synthesize",
    "Score": "Score",
}


# Raised inside the progress callback to stop a job that was asked to cancel
class JobCancelled(ExecutionCancelled):
    pass


# Raised by submit when the run is already Pending or Running, or has Completed
class RunNotStartable(Exception):
    pass


class JobAdmissionRejected(Exception):
    """The app-wide or per-user active-job allowance is already consumed."""




def now() -> str:
    return datetime.now(timezone.utc).isoformat()


# The job shape the frontend reads. error is only set for a Failed job.
def job_response(job) -> dict:
    return {
        "id": job["id"],
        "status": job["status"],
        "step": job["step"] if job["step"] in {*STAGES.values(), "Review"} else None,
        "done": job["done"],
        "total": job["total"],
        "error": stored_error(job["error"]),
    }


# The session helpers take a connection (not a path), so they work inside any
# transaction: a worker's, or a route's.

# Rebuilds the LLooM session saved on the run. Models are never saved with it
# (API clients can't be pickled), so the caller gives fresh ones. `models` is the
# dict from build_models: distill_model, cluster_model, synth_model, score_model.
# models=None skips attaching them, for routes that only read results and never call an LLM.
# Only unpickle data this app saved itself: pickle can run code, so it is unsafe
# for anything from outside.
def load_session(connection, run_id: str, models: dict | None) -> Any:
    run = get_run(connection, run_id)
    if run is None:
        raise ValueError(f"Run {run_id} does not exist")
    if run["session_pickle"] is None:
        raise ValueError(f"Run {run_id} has no saved session")

    session = pickle.loads(run["session_pickle"])
    if models is None:
        return session
    session.distill_model = models["distill_model"]
    session.cluster_model = models["cluster_model"]
    session.synth_model = models["synth_model"]
    session.score_model = models["score_model"]
    return session


# get_pkl_str() pickles the session without its models. Saves the number of active
# concepts with it, so routes can show it without unpickling. The cost is recorded
# separately (record_spend). The other columns are passed as None, so they stay as they were.
def save_session(connection, run_id: str, session: Any) -> None:
    update_run_state(
        connection,
        run_id=run_id,
        generation_estimate=None,
        score_estimate=None,
        session_pickle=session.get_pkl_str(),
        cost_so_far=None,
        concept_count=sum(1 for concept in session.concepts.values() if concept.active),
        elapsed_seconds=None,
        updated_at=now(),
    )


# Adds this attempt's spend to what earlier attempts recorded, whatever way it ended.
# Every attempt starts from the draft's session, so session.cost only covers this attempt.
# LLooM adds to session.cost after each batch of calls, so a failed or cancelled attempt
# still knows what it spent; only calls in flight when it stopped are missed.
def record_spend(connection, run_id: str, session: Any) -> None:
    spent = get_run(connection, run_id)["cost_so_far"] + float(sum(session.cost.values()))
    update_run_state(
        connection,
        run_id=run_id,
        generation_estimate=None,
        score_estimate=None,
        session_pickle=None,
        cost_so_far=spent,
        elapsed_seconds=None,
        updated_at=now(),
    )


# Puts a job and its run in a final status (Completed, Failed or Cancelled). The job
# keeps the step, done and total it last reported, so the frontend can still show
# where it stopped. Takes a connection, so the caller decides what else goes in
# the same transaction (the worker saves the session in it).
def finish_job(
    connection,
    job_id: str,
    run_id: str,
    status: str,
    error: str | None,
) -> None:
    time = now()
    job = get_job(connection, job_id)
    update_job_progress(
        connection,
        job_id=job_id,
        status=status,
        step=job["step"],
        done=job["done"],
        total=job["total"],
        error=error,
        updated_at=time,
    )
    update_run_status(
        connection,
        run_id=run_id,
        status=status,
        previous_status=get_run(connection, run_id)["status"],
        updated_at=time,
    )


# Asks a job to cancel. Returns False if it can't (it doesn't exist, or already finished).
# A Running job is only flagged: the worker raises JobCancelled at its next progress call.
# A Pending job has not started, so it is cancelled on the spot, along with its run,
# instead of staying Pending until the worker gets to it.
def cancel_job(connection, job_id: str) -> bool:
    if not request_job_cancel(connection, job_id=job_id, updated_at=now()):
        return False

    # Read the status AFTER writing the flag: from our write until we commit, nobody
    # else can change the database, so the worker can't start the job in between
    job = get_job(connection, job_id)
    if job["status"] == "Pending":
        finish_job(connection, job_id, job["run_id"], "Cancelled", None)
    return True


# Runs work in the background, one job at a time.
# It is given the database PATH, not a connection: a connection belongs to one
# request (or one thread), and the worker keeps going after the request has ended,
# so every step opens its own short connection with transaction().
class JobManager:
    # get_models: a function that returns fresh models (the build_models dict)
    def __init__(self, db_path: str, get_models: Callable[[], dict], *, close_models: Callable[[dict], Awaitable[None]] | None = None) -> None:
        self.db_path = db_path
        self.get_models = get_models
        # Injected factories own their clients unless cleanup is explicitly supplied.
        self.close_models = close_models
        # One worker: extra jobs wait in the executor's queue, still Pending
        self.executor = ThreadPoolExecutor(max_workers=1)

    def submit(self, run_id: str, fn: Work, model_config: dict | None = None) -> str:
        """Record a Pending job for the run, schedule fn, and return the job ID at once.

        Raises ValueError if the run does not exist, and RunNotStartable if it
        is not Draft, Failed or Cancelled.
        """
        job_id = uuid.uuid4().hex
        time = now()

        with transaction(self.db_path, immediate=True) as connection:
            run = get_run(connection, run_id)
            if run is None:
                raise ValueError(f"Run {run_id} does not exist")
            owner_id = get_project_owner_for_run(connection, run_id)
            if not owner_id:
                raise ValueError("Run has no project owner")
            if run["status"] not in {"Draft", "Failed", "Cancelled"}:
                raise RunNotStartable(f"Run {run_id} is {run['status']} and can't be started")

            user_active = connection.execute(
                """SELECT 1 FROM jobs j JOIN runs r ON r.id=j.run_id
                   JOIN projects p ON p.id=r.project_id
                   WHERE p.owner_user_id=? AND j.status IN ('Pending','Running') LIMIT 1""",
                (owner_id,),
            ).fetchone()
            if user_active is not None:
                raise JobAdmissionRejected("You already have an analysis pending or running. Wait for it to finish or cancel it before starting another.")

            counts = connection.execute(
                "SELECT status, COUNT(*) AS n FROM jobs WHERE status IN ('Pending','Running') GROUP BY status"
            ).fetchall()
            global_counts = {row["status"]: row["n"] for row in counts}
            if global_counts.get("Running", 0) > 1 or global_counts.get("Pending", 0) >= 1:
                raise JobAdmissionRejected("The analysis queue is full. Wait for an active run to finish or cancel it, then retry.")

            # Claim the run first: this is what stops a double Start
            if not claim_run(connection, run_id=run_id, updated_at=time):
                run = get_run(connection, run_id)
                if run is None:
                    raise ValueError(f"Run {run_id} does not exist")
                raise RunNotStartable(f"Run {run_id} is {run['status']} and can't be started")

            create_job(
                connection,
                job_id=job_id,
                run_id=run_id,
                status="Pending",
                step=None,
                done=0,
                total=0,
                error=None,
                created_at=time,
                updated_at=time,
            )
        # The with block has committed by here, so anyone polling can see the job.
        # Only then do we hand the work to the worker.

        self.executor.submit(self._work, job_id, run_id, fn, model_config)
        return job_id

    # Runs in the worker thread, when it is this job's turn
    @provider_diagnostics
    def _work(self, job_id: str, run_id: str, fn: Work, model_config: dict | None = None) -> None:
        # Nothing may escape this method: an exception here would vanish inside
        # the executor's Future and leave the job Running forever. Every way out
        # ends with the job and the run in a final status.
        attempt = {}  # the session, once it is loaded
        try:
            time = now()
            with transaction(self.db_path) as connection:
                # Cancelled while it was waiting in the queue (cancel_job already
                # marked it and its run Cancelled): leave everything alone. The run
                # may even have a newer job by now, and touching it would overwrite that.
                if not start_job(connection, job_id=job_id, updated_at=time):
                    return
                update_run_status(
                    connection,
                    run_id=run_id,
                    status="Running",
                    previous_status="Pending",
                    updated_at=time,
                )
                cancelled = is_cancel_requested(connection, job_id)

            # Flagged but not yet Cancelled: don't run it
            if cancelled:
                raise JobCancelled()

            # Short connections on purpose: none is held open while fn runs (it can
            # take minutes), so other requests are never blocked by this job
            async def run_work():
                # Resolve owner from persisted project/run relationships, never from
                # a request cookie or client-supplied identifier.
                with transaction(self.db_path) as connection:
                    owner_id = get_project_owner_for_run(connection, run_id)
                if not owner_id:
                    raise RuntimeError("Run has no project owner")
                if len(inspect.signature(self.get_models).parameters) == 0:
                    models = self.get_models()
                else:
                    models = self.get_models({"id": owner_id}, model_config)
                try:
                    with transaction(self.db_path) as connection:
                        session = load_session(connection, run_id, models)
                    # Kept outside, so a failed or cancelled attempt can still record its spend
                    attempt["session"] = session
                    await fn(session, self._progress(job_id))
                    return session
                finally:
                    if self.close_models is not None:
                        await self.close_models(models)

            # Work and owned-client cleanup share one event loop, even on failure.
            session = asyncio.run(run_work())

            # Only reached if fn finished without an error. The session is saved
            # in the same transaction that marks the job Completed, so they
            # can't disagree.
            with transaction(self.db_path) as connection:
                save_session(connection, run_id, session)
                record_spend(connection, run_id, session)
                finish_job(connection, job_id, run_id, "Completed", None)
        except JobCancelled:
            # The saved session is left as it was before the job started, so a retry
            # starts from the draft. Only what it spent is kept.
            with transaction(self.db_path) as connection:
                if "session" in attempt:
                    record_spend(connection, run_id, attempt["session"])
                finish_job(connection, job_id, run_id, "Cancelled", None)
        except Exception as error:
            message = safe_message(error)
            if isinstance(error, HTTPException) and isinstance(error.detail, str):
                message = stored_error(error.detail)
            logger.warning("Execution failed (%s)", failure_category(error))
            with transaction(self.db_path) as connection:
                if "session" in attempt:
                    record_spend(connection, run_id, attempt["session"])
                finish_job(connection, job_id, run_id, "Failed", message)

    # Builds the progress(step, done, total) callback for one job
    def _progress(self, job_id: str) -> Progress:
        def progress(step: str, done: int, total: int) -> None:
            with transaction(self.db_path) as connection:
                # LLooM calls this at the start of each step, so this is the
                # moment a cancel request can take effect
                if is_cancel_requested(connection, job_id):
                    raise JobCancelled()

                update_job_progress(
                    connection,
                    job_id=job_id,
                    status="Running",
                    step=STAGES.get(step, step if step in STAGES.values() else None),
                    done=done,
                    total=total,
                    error=None,
                    updated_at=now(),
                )

        return progress

    # Lets the job that is running finish, and drops the ones still waiting. Dropped
    # jobs stay Pending in the database, and the next startup marks them Failed.
    def shutdown(self, wait: bool = True) -> None:
        self.executor.shutdown(wait=wait, cancel_futures=True)
