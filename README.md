# Logs to evals

Upload raw production LLM logs (OpenAI chat format). Get back your traffic split into task types, an eval set sampled from it, a head-to-head of cheaper models against your current one through an OpenAI-compatible gateway (RouterPlus), and the cheapest model that keeps quality for each task, with projected savings.

Work in progress. See `AGENTS.md` for project rules.

## Setup

Needs Node 24+ and pnpm.

```sh
pnpm install
cp .env.example .env.local   # then fill in the empty values
pnpm db:migrate              # creates data/app.db
pnpm models:sync             # pulls model prices from the RouterPlus catalog
```

The first clustering job downloads the local embedding model (about 23 MB) into `data/models-cache/`.

Then pick your incumbent and candidate models in `models.config.ts`. Every ID must exist in `src/generated/model-catalog.json`.

## Run

```sh
pnpm dev      # web app on http://localhost:3000
pnpm worker   # job worker (separate terminal)
```

## Run without gateway credit (mock mode)

A local mock of the gateway serves synthetic `mock/*` models with made-up prices (`fixtures/mock-catalog.json`, `models.mock.config.ts`). In `.env.local` set:

```sh
MODEL_PROFILE=mock
GATEWAY_BASE_URL=http://localhost:4010/v1
GATEWAY_API_KEY=mock-key
LABELER_MODEL=mock/labeler
JUDGE_BASE_URL=http://localhost:4010/v1
JUDGE_API_KEY=mock-key
JUDGE_MODEL=mock/judge
```

Then run `pnpm mock:gateway` in a third terminal. Runs made this way are stored with `profile: "mock"`. Switch to `MODEL_PROFILE=real` and the RouterPlus base URL once you have credit.

## Run on the Claude API (direct mode)

Calls Anthropic directly instead of a gateway, with the models in `models.direct.config.ts` (incumbent Claude Fable 5.1, candidates from Fable 5 down to Sonnet 5) and list prices from `catalogs/anthropic.json`. In `.env.local`:

```sh
MODEL_PROFILE=direct
ANTHROPIC_API_KEY=sk-ant-...
JUDGE_MODEL=claude-fable-5-1
LABELER_MODEL=claude-sonnet-5
```

Run `pnpm claude:smoke` first: one tiny call per model (a few cents) to check the key, model IDs, streaming and tool calls. Cost in this mode is list price times usage, since the Claude API returns no cost. Request fields a model rejects (`temperature` on newer models, forced `tool_choice`, `json_object`) are dropped and the replay is flagged. RouterPlus stays available as `MODEL_PROFILE=real`.

## Scoring

When a run's replays finish, the worker scores every candidate answer against the incumbent's logged answer. Deterministic checks run first (valid JSON and schema, tool name and arguments, same label, no refusal); a failed check is `worse` with no judge call, and identical answers are `equal`. The rest go to the judge model (`JUDGE_*` env), twice with the answers swapped; if the two calls disagree the result is `equal`. `GET /api/runs/:id/scores` gives each (cluster, model) its non-inferiority rate, a 95% bootstrap interval and its case count, and `PATCH /api/scores/:id` records a reviewer's override.

The incumbent's answer is the reference, not ground truth: a candidate that is right where the incumbent was wrong can be scored `worse`.

`pnpm judge:sanity` checks the judge against 20 hand-labelled pairs and reports agreement. It calls the judge model, so it runs only when you ask.

## Report and exports

After scoring, `GET /api/runs/:id/report` returns the recommendation per task, savings with a range, latency, a capacity profile and the limitations. Add `?bar=0.9`, `?strict=false` or `?monthlyVolume=100000` to recompute from stored scores without re-running anything. Exports: `/report.md`, `/routing.json` (gateway-neutral), `/routerplus-policies.json` (one RouterPlus routing policy per task) and `/router.ts` (a dependency-free client helper that picks the task, model and API key for a request). Gateway key limits for the capacity check are in `limits.config.ts`.

## Using the app

Open http://localhost:3000 with `pnpm dev` and `pnpm worker` running. Create a project, then follow the steps in the sidebar: upload a JSONL file, look over the traffic map (rename or merge tasks), check the eval set (pin or exclude cases), pick candidate models and start a run, then open the report. On the report, drag the quality bar or turn off strict mode to recompute; click "Review cases" to see both answers side by side and override a verdict. "Print / Save as PDF" gives a clean printout, and "Create share link" makes a read-only `/r/<token>` page that shows numbers and task names only, never prompts or answers. A run can be paused and resumed; finished calls are kept.

## Check

```sh
pnpm typecheck
pnpm lint
pnpm test
```

## Data

Uploaded logs, the SQLite database and model caches live in `data/`, which is git-ignored. Logs are treated as real user conversations: the app never prints their content, only IDs and counts.
