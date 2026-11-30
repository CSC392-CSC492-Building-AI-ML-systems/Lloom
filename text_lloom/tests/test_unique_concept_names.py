# F2: concept names must be unique, because the matrix and exports use them as column names
import asyncio

import pandas as pd
from test_a4_progress import fake_pipeline, sess  # noqa: F401 (sess is a fixture)

import text_lloom.workbench as wb
from text_lloom.concept import Concept
from text_lloom.concept_induction import unique_concept_names


def test_gen_numbers_repeated_concept_names(sess, monkeypatch):
    fake_pipeline(monkeypatch)

    async def synthesize(sess, **kwargs):
        for _ in range(2):
            c = Concept("Delivery", "Is it late?", ["1"], active=False)
            sess.concepts[c.id] = c
        return pd.DataFrame({"id": ["1"], "concept_name": ["Delivery"], "concept_prompt": ["Is it late?"]}), ""

    monkeypatch.setattr(wb, "synthesize", synthesize)
    asyncio.run(sess.gen(debug=False, params={"filter_n_quotes": 1, "summ_n_bullets": 1, "synth_n_concepts": 2}))
    assert sorted(c.name for c in sess.concepts.values()) == ["Delivery", "Delivery (2)"]


def test_export_works_once_names_are_unique(scored_lloom):
    dogs, cats = scored_lloom.concepts.values()
    cats.name = dogs.name
    unique_concept_names(scored_lloom.concepts)
    exported = scored_lloom.export_df()
    assert set(exported["concept"]) <= {"Dogs", "Dogs (2)"}
