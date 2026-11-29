# Internal documentation

Start with the [root README](../README.md) to install and demonstrate the current application.
The following consolidate the integration reports formerly appended to the component READMEs:

| Document | Responsibility |
|---|---|
| [Web architecture](web-architecture.md) | Current data sources, API boundaries, lifecycle, result semantics and security |
| [Testing](testing.md) | Canonical offline regression/browser setup, test distinctions and performance evidence |
| [Known limitations](known-limitations.md) | Current risks, defensive behavior and follow-ups, including observed local-model behavior |

Original planning/review material is retained for traceability:

- [D1.1 backend plan](d1.1-backend-plan-edited.md)
- [D1.2 frontend alignment specification](d1.2-frontend-todo.md)
- [Develop review findings](develop-review-fixes.md)
- [Deliverables](deliverables.md)

These historical documents can describe work prospectively or name fixture types that are
now separate API types. In particular, the old instruction to display FastAPI `detail` directly
is superseded by the sanitization boundary. Widget assets now load lazily, and missing-score
handling and score-cost estimation have been corrected since the review notes. Use current
source/tests, Swagger and the architecture document for implemented behavior; do not interpret
historical task lists as proof that execution/results are still unimplemented.
