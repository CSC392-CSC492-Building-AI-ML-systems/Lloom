# Internal documentation

Start with the [LLooM Web README](../lloom_web/README.md) for the web application. The [root README](../README.md) remains the entry point for the original LLooM Python library and notebook interface.

## Current references

| Document | Responsibility |
|---|---|
| [Deployment and operations](../deploy/README.md) | Current Compose deployment, secrets, OAuth, storage, backup/restore and operations |
| [Web architecture](web-architecture.md) | Current services, API boundaries, lifecycle, result semantics and security |
| [Testing and acceptance](testing.md) | Current offline regression/browser setup and retained/performed verification records |
| [Known limitations](known-limitations.md) | Current risks, defensive behavior and follow-ups |
| [Account settings](account-settings.md) | Account deletion and retention behavior |
| [Dataset management](dataset-management.md) | Dataset routes and lifecycle details |
| [Run settings](run-settings.md) | Draft/run settings, deletion and concurrency details |
| [API README](../lloom_api/README.md) | Backend setup, authentication and API behavior |
| [Local models](../lloom_api/LOCAL_MODELS.md) | Optional local/developer Ollama setup |

## Historical project records

The following plans, integration notes, and reviews are retained in place for project history. They may describe intended work or an earlier implementation state; use the current references above and the implementation as the source of truth.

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

In particular, the old instruction to display FastAPI `detail` directly is superseded by the
sanitization boundary. Widget assets now load lazily, and missing-score handling and score-cost
estimation have been corrected since the review notes. Do not interpret historical task lists
as evidence that current features remain unimplemented.
