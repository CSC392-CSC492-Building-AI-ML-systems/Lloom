# Merged concept must be stored under its own ID, or its scores can't be found later
import asyncio

from test_c6 import GOOD_MERGE_REPLY, replying

from text_lloom.concept import Concept
from text_lloom.concept_induction import review_merge


def test_merged_concept_is_stored_under_its_own_id():
    a = Concept(name="A", prompt="pa", example_ids=["1"], active=False)
    b = Concept(name="B", prompt="pb", example_ids=["2"], active=False)
    out, _, merged = asyncio.run(review_merge({a.id: a, b.id: b}, None, "concept", replying(GOOD_MERGE_REPLY), sess=None))
    assert len(merged) == 1
    assert [c.name for c in out.values()] == ["N"]
    assert all(key == c.id for key, c in out.items())
