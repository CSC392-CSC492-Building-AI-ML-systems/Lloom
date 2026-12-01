# LLooM Web frontend

Next.js 16 / React 19 / TypeScript interface for the persisted LLooM workflow.
Start with the [repository README](../README.md) for demonstration modes, Python setup,
provider selection and the shared UI walkthrough. Fixture demonstrations need no backend.

## Setup

From the repository root, in a separate terminal:

```text
cd lloom_web
npm ci
npm run dev -- --hostname 127.0.0.1 --port 3000
```

Open http://localhost:3000. Real modes need FastAPI on 8000; without it, Home and Model
Settings cannot authenticate. Start FastAPI with the explicit local development authentication
settings in [the API README](../lloom_api/README.md#openai-demo), then sign in with the local
development account. Fixture demonstrations below remain available after sign-in.

`LLOOM_API_BASE_URL` is server-only and defaults to `http://localhost:8000`.
For overrides copy this directory's `.env.example` to `.env.local`: `copy .env.example .env.local`
in CMD, or `cp .env.example .env.local` on macOS/Linux. Alternatively use a process variable.
Restart Next.js after changes. `.env.local` is ignored; never put provider keys in frontend
configuration. The root `.env` is a separate Python-provider example.

## Fixture demo

These URLs contain illustrative data, not uploaded datasets or real model output:

The project pages require a valid session. In development, enable the explicit local auth
bypass described above; production requires Google sign-in and never exposes an auth bypass.

| Demo | URL |
|---|---|
| Workspace / simulated new run | http://localhost:3000/projects/1 |
| Empty workspace | http://localhost:3000/projects/3 |
| Resume draft | http://localhost:3000/projects/1/runs/new?draft=run-3 |
| Review draft | http://localhost:3000/projects/1/runs/new/review?draft=run-3 |
| Successful progress preview | http://localhost:3000/projects/1/runs/demo-success/progress |
| Failure/retry preview | http://localhost:3000/projects/1/runs/demo-failure/progress |
| Political Explorer | http://localhost:3000/projects/1/runs/run-2/results |
| Survey Explorer | http://localhost:3000/projects/1/runs/run-1/results |
| Reddit Explorer | http://localhost:3000/projects/2/runs/reddit-run-1/results |
| Concept / matches | http://localhost:3000/projects/1/runs/run-2/results/concepts/political-posts-concept-1 |
| Non-matches | http://localhost:3000/projects/1/runs/run-2/results/concepts/political-posts-concept-1?view=non-matches |
| Synthetic Likes slice | http://localhost:3000/projects/1/runs/run-2/results/concepts/political-posts-concept-1?groupBy=syntheticLikes&slice=likes-30-69&view=matches |
| Document modal | http://localhost:3000/projects/1/runs/run-2/results/concepts/political-posts-concept-1?document=0002 |
| Zero-score document | http://localhost:3000/projects/1/runs/run-2/results/concepts/political-posts-concept-1?view=non-matches&document=0001 |

For a quick demo, open Political Explorer, select a concept, switch tabs, search/sort/page,
open a document, and use Back/Forward. `political-posts-concept-6` has zero matches. Survey
results have no metadata grouping; Political Likes metadata is synthetic.

For simulation, open workspace 1, resume its draft, choose Next and Start Run. Cancellation
and retry are demonstrations only. The failure preview deliberately fails on every attempt.
Progress-preview URLs start a local simulation on arrival, never a backend job.
Temporary `sim-*` runs require the same in-memory project session; refresh/leaving the project
can discard them. Completed fixture results above support direct access and refresh.
No synthetic fixture exports are implemented. Model Settings and Create Project are real
backend screens, not fixture simulations. Fixture Add Dataset only demonstrates local validation.
On the authenticated dashboard, search filters the already-loaded project list by name or
description without changing its last-opened order. Fixture projects remain on their explicit
demo routes and are not added to the authenticated dashboard list. The header Help dialog links
to the verified [LLooM getting-started guide](https://stanfordhci.github.io/lloom/about/get-started.html)
and [CHI 2024 research paper](https://doi.org/10.1145/3613904.3642830). Outlier Details is
available from the results chart and matrix; it lists only fully scored documents that match
no active concept and supports the existing Document Details dialog.

## Development and verification

Run from `lloom_web` (use `npm.cmd` if PowerShell blocks `npm.ps1`):

```text
npm test
npm run check
npm run build
npm run start -- --hostname 127.0.0.1 --port 3000
```

Stop the dev server before using the same port for production. `check` runs ESLint, TypeScript
and source formatting; `npm run format` formats source files. Building may need access to
Google Fonts for Roboto. Node tests do not make provider calls. See
[offline testing](../internal_docs/testing.md) for isolated production browser tests,
upload/settings/draft/execution/results regressions and performance measurement.

Real projects support persistent drafts, progress, cancellation/retry, dataset management,
project/run/account settings, model configuration and results/exports. Advanced model settings
and a separate manual concept-selection stage are not exposed.
Real failures never select fixtures. See [architecture](../internal_docs/web-architecture.md),
[limitations](../internal_docs/known-limitations.md), [AGENTS.md](AGENTS.md), and
[Figma](https://www.figma.com/design/ZD63PswmLrGbgtIn4OulsL/LLooM-Web-UI-Design).
