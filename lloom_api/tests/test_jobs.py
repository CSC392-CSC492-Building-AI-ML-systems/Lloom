import asyncio
import pickle
import threading
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest

from app.db import (
    create_dataset,
    create_job,
    create_project,
    create_run,
    fail_interrupted_jobs,
    get_job,
    get_latest_job,
    get_run,
    initialize_database,
    transaction,
    update_run_state,
)
from app.jobs import JobAdmissionRejected, JobManager, cancel_job
from app.jobs import JobCancelled
from app.settings import close_models


TIMESTAMP = "2026-11-22T12:00:00Z"
LATER = "2026-11-22T13:00:00Z"

# The four models LLooM's build_models returns. The jobs here never call them.
MODELS = {"distill_model": 1, "cluster_model": 2, "synth_model": 3, "score_model": 4}


# Stands in for a LLooM session: it can be pickled, and its label shows whether
# the saved copy is the old one or one a job changed.
class FakeSession:
    cost = {}  # saving a session records its cost and active concepts
    concepts = {}

    def __init__(self, label):
        self.label = label

    def get_pkl_str(self):
        return pickle.dumps(self)


def make_database(tmp_path):
    path = str(tmp_path / "jobs.db")
    initialize_database(path)

    with transaction(path) as connection:
        connection.execute("""INSERT INTO users
            (id,identity_provider,provider_sub,created_at,updated_at)
            VALUES ('test-user','development','test-user',?,?)""", (TIMESTAMP, TIMESTAMP))
        connection.execute("""INSERT INTO users
            (id,identity_provider,provider_sub,created_at,updated_at)
            VALUES ('other-user','development','other-user',?,?)""", (TIMESTAMP, TIMESTAMP))
        create_project(
            connection,
            project_id="project-1",
            name="My project",
            description="",
            created_at=TIMESTAMP,
            last_opened_at=TIMESTAMP,
            owner_user_id="test-user",
        )
        create_dataset(
            connection,
            dataset_id="dataset-1",
            project_id="project-1",
            name="responses.csv",
            format="CSV",
            file_blob=b"",
            columns=[],
            text_columns=[],
            row_count=0,
            sample_rows=[],
            id_column=None,
            created_at=TIMESTAMP,
        )
        create_project(connection, project_id="project-2", name="Other", description="",
                       created_at=TIMESTAMP, last_opened_at=TIMESTAMP, owner_user_id="other-user")
        create_dataset(connection, dataset_id="dataset-2", project_id="project-2", name="other.csv",
                       format="CSV", file_blob=b"", columns=[], text_columns=[], row_count=0,
                       sample_rows=[], id_column=None, created_at=TIMESTAMP)
    return path


# A run whose saved session is labelled "before"
def add_run(path, run_id, status="Draft", project_id="project-1"):
    with transaction(path) as connection:
        create_run(
            connection,
            run_id=run_id,
            project_id=project_id,
            dataset_id="dataset-2" if project_id == "project-2" else "dataset-1",
            name=run_id,
            config={},
            status=status,
            params={},
            generation_estimate=None,
            score_estimate=None,
            session_pickle=pickle.dumps(FakeSession("before")),
            created_at=TIMESTAMP,
            updated_at=TIMESTAMP,
        )


def add_job(path, job_id, run_id, status):
    with transaction(path) as connection:
        create_job(
            connection,
            job_id=job_id,
            run_id=run_id,
            status=status,
            step=None,
            done=0,
            total=0,
            error=None,
            created_at=TIMESTAMP,
            updated_at=TIMESTAMP,
        )


def read_state(path, job_id, run_id):
    with transaction(path) as connection:
        return get_job(connection, job_id), get_run(connection, run_id)


def saved_label(run):
    return pickle.loads(run["session_pickle"]).label


# Submits one job and waits for the worker to finish it
def run_job(path, run_id, work):
    manager = JobManager(path, lambda: MODELS)
    job_id = manager.submit(run_id, work)
    manager.executor.shutdown(wait=True)
    return job_id


def test_a_job_reports_progress_and_finishes(tmp_path):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    seen = {}

    async def work(session, progress):
        seen["model"] = session.distill_model
        progress("Distill-filter", 1, 5)
        progress("Review", 2, 5)  # a LLooM step name: shown as the Synthesize stage
        session.label = "after"

    job_id = run_job(path, "run-1", work)
    job, run = read_state(path, job_id, "run-1")

    assert job["status"] == "Completed"
    assert run["status"] == "Completed"
    assert (job["step"], job["done"], job["total"]) == ("Synthesize", 2, 5)
    assert seen["model"] == 1  # the job got a session with fresh models attached
    assert saved_label(run) == "after"


def test_a_job_that_raises_fails_and_leaves_the_saved_session_alone(tmp_path):
    path = make_database(tmp_path)
    add_run(path, "run-1")

    async def work(session, progress):
        progress("Score", 1, 5)
        session.label = "half scored"
        raise ValueError("the model failed")

    job_id = run_job(path, "run-1", work)
    job, run = read_state(path, job_id, "run-1")

    assert job["status"] == "Failed"
    assert job["error"] == "Execution failed. Check model settings and backend configuration before retrying."
    assert run["status"] == "Failed"
    assert saved_label(run) == "before"


def test_cancelling_a_running_job_stops_it_at_its_next_progress_call(tmp_path):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    reached = []

    async def work(session, progress):
        progress("Cluster", 1, 5)

        # Cancel from outside the job, the way the route does
        with transaction(path) as connection:
            job = get_latest_job(connection, "run-1")
            assert cancel_job(connection, job["id"])

        session.label = "half done"
        progress("Synthesize", 2, 5)  # this call must raise
        reached.append("after the progress call")

    job_id = run_job(path, "run-1", work)
    job, run = read_state(path, job_id, "run-1")

    assert reached == []
    assert job["status"] == "Cancelled"
    assert run["status"] == "Cancelled"
    assert job["step"] == "Cluster"  # where it stopped
    assert saved_label(run) == "before"


# Spend: every attempt's cost is added to the run's, whatever way the job ends.
# Earlier attempts already recorded `earlier`.
def set_spent(path, run_id, earlier):
    with transaction(path) as connection:
        update_run_state(connection, run_id=run_id, generation_estimate=None, score_estimate=None,
                         session_pickle=None, cost_so_far=earlier, elapsed_seconds=None, updated_at=TIMESTAMP)


def test_a_finished_job_adds_its_spend_to_earlier_attempts(tmp_path):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    set_spent(path, "run-1", 0.2)

    async def work(session, progress):
        session.cost = {"Score": 0.3}

    job_id = run_job(path, "run-1", work)
    job, run = read_state(path, job_id, "run-1")
    assert job["status"] == "Completed"
    assert run["cost_so_far"] == pytest.approx(0.5)


def test_a_job_that_raises_records_its_spend(tmp_path):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    set_spent(path, "run-1", 0.2)

    async def work(session, progress):
        session.cost = {"Score": 0.3}
        session.label = "half scored"
        raise ValueError("the model failed")

    job_id = run_job(path, "run-1", work)
    job, run = read_state(path, job_id, "run-1")
    assert job["status"] == "Failed"
    assert run["cost_so_far"] == pytest.approx(0.5)
    assert saved_label(run) == "before"  # the spend is saved, the session isn't


def test_a_cancelled_job_records_its_spend(tmp_path):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    set_spent(path, "run-1", 0.2)

    async def work(session, progress):
        session.cost = {"Cluster": 0.3}
        with transaction(path) as connection:
            assert cancel_job(connection, get_latest_job(connection, "run-1")["id"])
        progress("Synthesize", 2, 5)  # raises JobCancelled

    job_id = run_job(path, "run-1", work)
    job, run = read_state(path, job_id, "run-1")
    assert job["status"] == "Cancelled"
    assert run["cost_so_far"] == pytest.approx(0.5)
    assert saved_label(run) == "before"


def test_startup_fails_jobs_that_never_finished_and_their_runs(tmp_path):
    path = make_database(tmp_path)
    for run_id, status in [
        ("run-running", "Running"),
        ("run-pending", "Pending"),
        ("run-done", "Completed"),
    ]:
        add_run(path, run_id, status)
        add_job(path, f"job-{run_id}", run_id, status)

    with transaction(path) as connection:
        fail_interrupted_jobs(connection, updated_at=LATER)

    for run_id in ["run-running", "run-pending"]:
        job, run = read_state(path, f"job-{run_id}", run_id)
        assert job["status"] == "Failed"
        assert job["error"] == "Server restarted"
        assert run["status"] == "Failed"
        assert saved_label(run) == "before"

    # A job that had already finished is not touched
    job, run = read_state(path, "job-run-done", "run-done")
    assert job["status"] == "Completed"
    assert job["error"] is None
    assert run["status"] == "Completed"


def test_cancelling_a_queued_job_cancels_it_at_once_and_leaves_a_restarted_run_alone(tmp_path):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    add_run(path, "run-2", project_id="project-2")
    add_run(path, "run-3", project_id="project-2")
    manager = JobManager(path, lambda: MODELS)
    started = threading.Event()
    gate = threading.Event()
    ran = []

    # Keeps the only worker busy, so the next jobs have to wait in the queue
    async def hold(session, progress):
        started.set()
        while not gate.is_set():
            await asyncio.sleep(0.01)

    async def work(session, progress):
        ran.append("ran")

    try:
        manager.submit("run-1", hold)
        assert started.wait(timeout=5)
        # Another account can occupy the one pending slot while the worker runs.
        queued_id = manager.submit("run-2", work)

        with transaction(path) as connection:
            assert cancel_job(connection, queued_id)

        # Cancelled right away, while the worker is still busy with run-1
        job, run = read_state(path, queued_id, "run-2")
        assert job["status"] == "Cancelled"
        assert run["status"] == "Cancelled"

        # One user cannot queue another run while their first is Pending.
        pending_id = manager.submit("run-3", work)
        with pytest.raises(JobAdmissionRejected):
            manager.submit("run-2", work)
        with transaction(path) as connection:
            assert connection.execute("SELECT count(*) FROM jobs WHERE run_id='run-2'").fetchone()[0] == 1
            assert get_run(connection, "run-2")["status"] == "Cancelled"
        assert read_state(path, pending_id, "run-3")[1]["status"] == "Pending"
        with transaction(path) as connection:
            assert cancel_job(connection, pending_id)
        restarted_id = manager.submit("run-2", work)
    finally:
        gate.set()
    manager.executor.shutdown(wait=True)

    old_job, _ = read_state(path, queued_id, "run-2")
    new_job, _ = read_state(path, restarted_id, "run-2")

    assert old_job["status"] == "Cancelled"
    assert new_job["status"] == "Completed"
    assert ran == ["ran"]  # only the restarted job did any work


def test_concurrent_job_admission_is_atomic_per_user(tmp_path):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    add_run(path, "run-2")
    manager = JobManager(path, lambda: MODELS)
    gate = threading.Event()
    started = threading.Event()

    async def hold(session, progress):
        started.set()
        while not gate.is_set():
            await asyncio.sleep(0.01)

    barrier = threading.Barrier(2)

    def submit(run_id):
        barrier.wait(timeout=5)
        try:
            return manager.submit(run_id, hold)
        except JobAdmissionRejected:
            return None

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(submit, ["run-1", "run-2"]))
        assert sum(job_id is not None for job_id in results) == 1
        assert started.wait(timeout=5)
        with transaction(path) as connection:
            assert connection.execute("SELECT count(*) FROM jobs WHERE status IN ('Pending','Running')").fetchone()[0] == 1
            statuses = {connection.execute("SELECT status FROM runs WHERE id=?", (run_id,)).fetchone()[0]
                        for run_id in ("run-1", "run-2")}
            assert statuses == {"Draft", "Running"}
    finally:
        gate.set()
        manager.shutdown()


@pytest.mark.parametrize("outcome", ["success", "failure", "cancel", "load_failure"])
def test_owned_models_close_in_work_loop_on_every_exit(tmp_path, monkeypatch, outcome):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    seen = {"closed": []}

    class Client:
        async def close(self):
            seen["closed"].append(asyncio.get_running_loop())

    def factory():
        seen["loop"] = asyncio.get_running_loop()
        return {role: SimpleNamespace(client=Client()) for role in MODELS}

    # Like LLooM, the saved fake session excludes clients.
    monkeypatch.setattr(FakeSession, "get_pkl_str", lambda session: pickle.dumps(FakeSession(session.label)))
    if outcome == "load_failure":
        def bad_load(*args):
            raise ValueError("unreadable session")
        monkeypatch.setattr("app.jobs.load_session", bad_load)

    async def work(session, progress):
        assert asyncio.get_running_loop() is seen["loop"]
        if outcome == "failure":
            raise ValueError("work failed")
        if outcome == "cancel":
            raise JobCancelled()

    manager = JobManager(path, factory, close_models=close_models)
    job_id = manager.submit("run-1", work)
    manager.shutdown()
    assert len(seen["closed"]) == 4
    assert all(loop is seen["loop"] for loop in seen["closed"])
    expected = {"success": "Completed", "failure": "Failed", "cancel": "Cancelled", "load_failure": "Failed"}
    assert read_state(path, job_id, "run-1")[0]["status"] == expected[outcome]


def test_injected_job_clients_are_not_closed(tmp_path, monkeypatch):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    closed = []
    class Client:
        def close(self):
            closed.append(True)
    models = {role: SimpleNamespace(client=Client()) for role in MODELS}
    monkeypatch.setattr(FakeSession, "get_pkl_str", lambda session: pickle.dumps(FakeSession(session.label)))
    async def work(session, progress):
        pass
    manager = JobManager(path, lambda: models)
    job_id = manager.submit("run-1", work)
    manager.shutdown()
    assert read_state(path, job_id, "run-1")[0]["status"] == "Completed"
    assert not closed
