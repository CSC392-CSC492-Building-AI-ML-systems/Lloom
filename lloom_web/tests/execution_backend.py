"""Test-only gates around B4.2 fake operations; JobManager owns all transitions.

No provider calls, fake database states, or production application modifications.
Gates time out and are released on shutdown so teardown cannot strand a worker.
"""
import asyncio
import importlib.util
import threading
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from fastapi import HTTPException


def install_execution(app, database):
    import text_lloom.workbench as wb
    from app.db import transaction

    source = Path(__file__).resolve().parents[2] / "lloom_api/tests/conftest.py"
    spec = importlib.util.spec_from_file_location("shared_fake_fixtures", source)
    fixtures = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixtures)
    patches = pytest.MonkeyPatch()
    fixtures.fake_run.__wrapped__(patches)
    # Keep the normal settings resolver: constructing dummy clients is safe;
    # every generation/scoring operation below is the existing B4.2 fake.
    lock = threading.Lock()
    state = {"hold": None, "entered": None, "failure": False, "cost": 0.03}
    release = threading.Event()
    release.set()

    async def gate(name):
        with lock:
            held = state["hold"] == name
            if held:
                state["entered"] = name
        if held:
            # Coroutine polling leaves the worker event loop responsive.
            for _ in range(12000):
                if release.is_set():
                    break
                await asyncio.sleep(0.01)
            else:
                raise RuntimeError("Test gate timed out")

    app.state.execution_gate = gate

    async def before_distill():
        await gate("distill")
        with lock:
            failure = state["failure"]
            state["failure"] = False
        if failure:
            raise RuntimeError("Provider rejected https://synthetic:private-synthetic-credential@example.invalid")

    def gated_distill(original):
        async def operation(*args, **kwargs):
            await before_distill()
            return await original(*args, **kwargs)
        return operation

    original_score_helper = fixtures.ci.score_helper

    async def score_helper(*args, **kwargs):
        await gate("score")
        return await original_score_helper(*args, **kwargs)

    original_score = wb.lloom.score

    async def score(session, *args, **kwargs):
        result = await original_score(session, *args, **kwargs)
        # After the final real progress callback: a cancellation here can lose
        # to successful completion, exactly as in the production worker.
        await gate("finish")
        session.cost["offline-test"] = state["cost"]
        return result

    patches.setattr(wb, "distill_filter", gated_distill(wb.distill_filter))
    patches.setattr(wb, "distill_summarize", gated_distill(wb.distill_summarize))
    patches.setattr(fixtures.ci, "score_helper", score_helper)
    patches.setattr(wb.lloom, "score", score)

    @app.post("/__test__/execution")
    def configure(hold: str = "none", fail: bool = False, cost: float = 0.03):
        if hold not in ("none", "distill", "score", "finish"):
            raise HTTPException(422, "Unknown gate")
        release.set()
        with lock:
            state.update(hold=None if hold == "none" else hold, entered=None, failure=fail, cost=cost)
            if hold != "none":
                release.clear()
        return {"ok": True}

    @app.get("/__test__/execution")
    def snapshot():
        with lock:
            return {"hold": state["hold"], "entered": state["entered"]}

    @app.post("/__test__/release")
    def release_gate():
        release.set()
        return {"ok": True}

    @app.delete("/__test__/settings")
    def clear_settings():
        # Only test-owned configuration, never execution lifecycle state.
        with transaction(database) as connection:
            connection.execute("DELETE FROM settings")
        return {"ok": True}

    original_lifespan = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(application):
        async with original_lifespan(application):
            try:
                yield
            finally:
                release.set()
        patches.undo()

    app.router.lifespan_context = lifespan
