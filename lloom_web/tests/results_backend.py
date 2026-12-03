"""Representative fake operations plus persisted B10 edge fixtures. Test process only."""
import pickle
import random

import pandas as pd
from fastapi import HTTPException
from fastapi.responses import JSONResponse


def install_results(app, database):
    import text_lloom.workbench as wb
    import text_lloom.concept_induction as ci
    from text_lloom.concept import Concept
    from app.db import transaction, get_run
    from app.jobs import save_session

    async def synthesize(cluster_df, doc_id_col, sess, **kwargs):
        ids = list(sess.in_df[doc_id_col].astype(str))
        concepts = [Concept(name, f"Is it about {name}?", ids[:2], False, summary=None if name == "Zero matches" else f"Deterministic {name} summary.") for name in ("Delivery", "Food", "Zero matches")]
        for c in concepts:
            sess.concepts[c.id] = c
        return pd.DataFrame({doc_id_col:[ids[0]]*3,"concept_name":[c.name for c in concepts],"concept_prompt":[c.prompt for c in concepts]}), ""

    async def score_helper(concept, batch_i, concept_id, df, text_col, doc_id_col, model, batch_size, get_highlights, sess, threshold):
        await app.state.execution_gate("score")
        positions = {str(v):i for i,v in enumerate(sess.in_df[doc_id_col])}
        rows = []
        for doc_id,text in zip(df[doc_id_col],df[text_col]):
            i = positions[str(doc_id)]
            score = float("nan") if i == 9 else 0.0 if concept.name == "Zero matches" else float(i < (8 if concept.name == "Delivery" else 4))
            rationale = "Unavailable fake score" if i == 9 else "<img src=x onerror=alert(1)> because delivery"
            rows.append([str(doc_id),text,concept_id,concept.name,concept.prompt,score,rationale,text[:30] if score == 1 else "",concept.seed])
        sess.results[concept_id] = pd.DataFrame(rows,columns=ci.SCORE_DF_OUT_COLS)
        return sess.results[concept_id]

    wb.synthesize = synthesize
    ci.score_helper = score_helper
    app.state.result_reads = 0
    app.state.results_failure = False
    originals = {}

    @app.middleware("http")
    async def observed_results(request, call_next):
        if request.url.path.endswith("/export"):
            # Native library exports shuffle representative highlights. Freeze
            # test randomness so distinct native/proxied downloads compare bytes.
            random.seed(0)
        if request.url.path.endswith("/results") and request.url.path.startswith("/runs/"):
            app.state.result_reads += 1
            if app.state.results_failure:
                return JSONResponse({"detail":"private-synthetic-credential C:/private/session.pkl"},status_code=503)
        return await call_next(request)

    @app.get("/__test__/results/reads")
    def reads():
        return {"reads":app.state.result_reads}

    @app.post("/__test__/results/availability")
    def availability(fail: bool = False):
        app.state.results_failure = fail
        return {"ok":True}

    @app.post("/__test__/results/{run_id}")
    def fixture(run_id: str, mode: str = "restore"):
        # Explicit edge fixtures alter only a completed test session, never job
        # transitions. The main integration workflow uses native fake execution.
        with transaction(database) as connection:
            run = get_run(connection, run_id)
            if run is None or run["status"] != "Completed":
                raise HTTPException(409,"Complete the isolated run first")
            originals.setdefault(run_id,run["session_pickle"])
            session = pickle.loads(originals[run_id])
            if mode == "unscored":
                concept = next(iter(session.concepts.values()))
                session.results.pop(concept.id,None)
            elif mode == "duplicate":
                session.in_df.loc[session.in_df.index[1],session.doc_id_col] = session.in_df.iloc[0][session.doc_id_col]
            elif mode == "empty":
                session.concepts = {}
                session.results = {}
            elif mode == "nested":
                session.in_df["nested"] = [{"x":i} for i in range(len(session.in_df))]
            elif mode == "unicode":
                column = session.doc_id_col
                mapping = {str(value): f"doc / café {i}" for i,value in enumerate(session.in_df[column])}
                for frame in (session.in_df,session.df_filtered,session.df_bullets):
                    frame[column] = frame[column].astype(str).map(lambda value: mapping.get(value, value))
                for concept in session.concepts.values():
                    concept.example_ids = [mapping[str(value)] for value in concept.example_ids]
                for frame in session.results.values():
                    frame["doc_id"] = frame["doc_id"].astype(str).map(mapping)
            elif mode != "restore":
                raise HTTPException(422,"Unknown edge fixture")
            save_session(connection,run_id,session)
        return {"ok":True}
