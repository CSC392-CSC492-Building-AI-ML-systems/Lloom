import logging

import pytest
from fastapi.testclient import TestClient

from app.db import transaction
from app.jobs import JobManager
from authenticated_app import create_resource_test_app as create_app
from text_lloom.errors import MESSAGES
from test_jobs import MODELS, add_run, make_database, read_state

SENSITIVE = "sk-fake-key Authorization: Bearer dummy https://user:password@provider/?key=private DATASET-TEXT <script>provider-body</script>"

def assert_private_absent(text):
    for marker in ("sk-fake", "Authorization:", "user:password", "DATASET-TEXT", "<script>", "provider-body", "response-body"):
        assert marker not in text



@pytest.mark.parametrize("stage", ["generation", "scoring", "embedding", "construction", "load", "save", "cleanup"])
def test_job_failure_persistence_and_api_serialization(tmp_path, monkeypatch, caplog, capsys, stage):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    monkeypatch.setenv("LLOOM_DB_PATH", path)

    def failure(*args, **kwargs):
        logging.getLogger("httpx2").error(SENSITIVE)
        raise RuntimeError(SENSITIVE)

    def models():
        return failure() if stage == "construction" else MODELS

    async def cleanup(models):
        if stage == "cleanup":
            failure()

    async def work(session, progress):
        progress("Score" if stage == "scoring" else "Cluster", 1, 3)
        if stage in {"generation", "scoring", "embedding"}:
            failure()

    # These fail at the actual worker boundaries, not fabricated lifecycle updates.
    with monkeypatch.context() as patch:
        if stage == "load":
            patch.setattr("app.jobs.load_session", failure)
        if stage == "save":
            patch.setattr("app.jobs.save_session", failure)
        manager = JobManager(path, models, close_models=cleanup)
        try:
            job_id = manager.submit("run-1", work)
        finally:
            manager.shutdown()
    job, run = read_state(path, job_id, "run-1")
    assert job["status"] == run["status"] == "Failed"
    assert job["error"] == MESSAGES["unexpected"]

    with TestClient(create_app(get_models=lambda: MODELS)) as api:
        for endpoint in (f"/jobs/{job_id}", "/runs/run-1"):
            response = api.get(endpoint)
            assert response.status_code == 200
            assert_private_absent(response.text)
            assert MESSAGES["unexpected"] in response.text
    captured = capsys.readouterr()
    assert_private_absent(caplog.text + captured.out + captured.err)


def test_legacy_errors_and_untrusted_stages_are_not_returned_or_rewritten(tmp_path, monkeypatch):
    path = make_database(tmp_path)
    add_run(path, "run-1")
    monkeypatch.setenv("LLOOM_DB_PATH", path)
    from test_jobs import add_job
    add_job(path, "old-job", "run-1", "Failed")
    with transaction(path) as connection:
        connection.execute("UPDATE jobs SET error=?, step=? WHERE id='old-job'", (SENSITIVE, SENSITIVE))
    with TestClient(create_app(get_models=lambda: MODELS)) as api:
        assert api.get("/jobs/old-job").json()["step"] is None
        for endpoint in ("/jobs/old-job", "/runs/run-1"):
            assert_private_absent(api.get(endpoint).text)
        # A legacy active row can also be returned by cooperative cancellation.
        with transaction(path) as connection:
            connection.execute("UPDATE jobs SET status='Running' WHERE id='old-job'")
        response = api.post("/runs/run-1/cancel")
        assert response.status_code == 200
        assert_private_absent(response.text)
    assert read_state(path, "old-job", "run-1")[0]["error"] == SENSITIVE


def test_unexpected_request_errors_do_not_escape_as_tracebacks(tmp_path, monkeypatch, caplog, capsys):
    monkeypatch.setenv("LLOOM_DB_PATH", str(tmp_path / "safe.db"))
    app = create_app(get_models=lambda: MODELS)
    @app.get("/__test__/failure")
    def fail():
        logging.getLogger("openai").error(SENSITIVE)
        raise RuntimeError(SENSITIVE)
    with TestClient(app) as api:
        response = api.get("/__test__/failure")
        assert response.status_code == 500
        assert response.json() == {"detail": MESSAGES["unexpected"]}
    captured = capsys.readouterr()
    assert_private_absent(response.text + caplog.text + captured.out + captured.err)


def test_owned_cleanup_logs_and_errors_are_safe(caplog, capsys):
    import asyncio
    from types import SimpleNamespace
    from app.settings import close_models
    closed = []
    class Client:
        async def close(self):
            closed.append(True)
            logging.getLogger("httpx2").error(SENSITIVE)
            raise RuntimeError(SENSITIVE)
    client = Client()
    asyncio.run(close_models({"first": SimpleNamespace(client=client), "shared": SimpleNamespace(client=client)}))
    assert closed == [True]
    captured = capsys.readouterr()
    assert_private_absent(caplog.text + captured.out + captured.err)


@pytest.mark.parametrize("operation", ["initialize_database", "fail_interrupted_jobs"])
def test_startup_failures_have_safe_tracebacks(tmp_path, monkeypatch, caplog, capsys, operation):
    import traceback
    from text_lloom.errors import SafeExecutionError
    monkeypatch.setenv("LLOOM_DB_PATH", str(tmp_path / "startup.db"))
    def failure(*args, **kwargs):
        logging.getLogger("httpcore").error(SENSITIVE)
        raise RuntimeError(SENSITIVE)
    monkeypatch.setattr("app.main." + operation, failure)
    with pytest.raises(SafeExecutionError) as error:
        with TestClient(create_app(get_models=lambda: MODELS)):
            pass
    trace = "".join(traceback.format_exception(type(error.value), error.value, error.value.__traceback__))
    captured = capsys.readouterr()
    assert_private_absent(trace + caplog.text + captured.out + captured.err)
