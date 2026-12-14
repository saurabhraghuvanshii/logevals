

# Logs to evals

Most teams send every LLM request to one expensive model because they have no evals to prove a cheaper one is safe. This tool builds those evals from the logs they already have, tests cheaper models on them, and says which model each task can move to and how much that saves.

https://github.com/user-attachments/assets/395c5646-31b0-46a5-8faa-175fcc0e3484

## What you get

You upload one JSONL file of production LLM calls (OpenAI chat format). The app then:

1. **Maps your traffic.** Groups requests into task types (for example "support ticket triage", "invoice extraction") and shows each one's share.
2. **Builds an eval set.** Samples typical, unusual and hard cases from every task. Your current model's logged answer is the reference.
3. **Tests cheaper models.** Replays every case on each candidate model with only the model changed, and records the answer, cost and latency.
4. **Scores the answers.** Deterministic checks first (valid JSON, right tool and arguments, same label), then a judge model compares the rest against your current model's answer, twice with the order swapped.
5. **Recommends a model per task.** The cheapest model that is at least as good on a set share of cases (the quality bar), with monthly savings as a range, the latency change, a capacity profile and the limits of the evidence.

You can export the result as a Markdown report, a gateway-neutral `routing.json`, RouterPlus routing policies (one per task), a small `router.ts` client helper, and the eval set in Braintrust JSONL format.

## How it works

```
JSONL logs ─► ingest ─► cluster ─► sample ─► replay ─► score ─► recommend ─► report + exports
              parse,    local      eval set   each case   hard      cheapest model
              dedupe,   embeddings per task   on each     checks,   that clears the
              redact    + k-means             candidate   judge     quality bar
```

- **Ingest** reads wrapped (`request`/`response`) and flat OpenAI-style records, drops duplicates and streaming fragments, and can mask emails, phone numbers and long digit runs before anything is stored.
- **Cluster** embeds each request locally (`@huggingface/transformers`, no API call), groups them with k-means, and asks a small model to name each group. You can rename and merge groups.
- **Sample** picks up to `MAX_EVAL_CASES_PER_CLUSTER` cases per task: mostly typical, some far from the centre, some long or tool-heavy. You can pin or exclude cases.
- **Replay** sends the logged request to each candidate with only `model` changed. It is resumable, respects rate limits, stops on "out of credit", and flags any request field the provider dropped.
- **Score** gives every (task, model) a non-inferiority rate (better or equal to the current model) with a 95% bootstrap interval.
- **Recommend** switches a task only when the candidate is cheaper, clears the bar on at least 20 cases, fails hard checks on under 2% of cases and, in strict mode, its interval's low end clears the bar minus 5 points. Otherwise the current model stays and the report says why.

The web app (Next.js) only queues work. A separate worker process runs the jobs, so a long run survives a page reload and can be paused and resumed.

## Three ways to run it

| `MODEL_PROFILE` | Calls go to | Models and prices | Cost | Use it for |
|---|---|---|---|---|
| `mock` | A local mock gateway (`pnpm mock:gateway`) | Made-up `mock/*` models, `fixtures/mock-catalog.json` | Free | Trying the app, development, tests |
| `direct` | The Claude API | `models.direct.config.ts`, list prices in `catalogs/anthropic.json` | Real money on your Anthropic key | A real result with only an Anthropic key |
| `real` | An OpenAI-compatible gateway (RouterPlus) | `models.config.ts`, prices synced from the gateway's public catalog | Real money on your gateway key | Comparing models across providers |

Profiles are never mixed: every run stores the profile it used, and mock runs are labelled as mock on every page and export.

## Quick start (mock mode, free, about 5 minutes)

Needs Node 24+ and pnpm.

```sh
pnpm install
cp .env.example .env.local
```

In `.env.local` set these (everything else can stay as it is):

```sh
MODEL_PROFILE=mock
GATEWAY_BASE_URL=http://localhost:4010/v1
GATEWAY_API_KEY=mock-key
JUDGE_BASE_URL=http://localhost:4010/v1
JUDGE_API_KEY=mock-key
JUDGE_MODEL=mock/judge
LABELER_MODEL=mock/labeler
```

Then:

```sh
pnpm db:migrate     # creates data/app.db; run it again after pulling new migrations
pnpm mock:gateway   # terminal 1: the mock gateway on port 4010
pnpm worker         # terminal 2: the job worker
pnpm dev            # terminal 3: the web app on http://localhost:3000
```

Open http://localhost:3000, create a project, and upload `fixtures/logs/four-groups.jsonl` (200 synthetic records). For a larger file, run `pnpm demo:seed` (see [Demo data](#demo-data)) and upload `data/demo/demo-logs.jsonl`.

The first clustering job downloads the local embedding model (about 23 MB) into `data/models-cache/`. If a page shows `no such table`, run `pnpm db:migrate`.

## Run on the Claude API (direct mode)

This needs only an Anthropic API key. The incumbent is Claude Fable 5.1 and the candidates run from Claude Fable 5 down to Claude Sonnet 5; edit `models.direct.config.ts` to change them. In `.env.local`:

```sh
MODEL_PROFILE=direct
ANTHROPIC_API_KEY=sk-ant-...
JUDGE_MODEL=claude-fable-5-1
LABELER_MODEL=claude-sonnet-5
```

The gateway and judge URL variables may stay empty in this mode. Then:

```sh
pnpm claude:smoke   # one tiny call per model (a few cents): checks the key, model IDs, streaming, tool calls
pnpm worker
pnpm dev
```

Things to know:

- **It costs real money.** The "Run models" page shows an estimate per model before you start, and a run above `RUN_BUDGET_USD` (default 5) needs an explicit tick. Judge calls come on top of the estimate. Pick fewer candidates or lower `MAX_EVAL_CASES_PER_CLUSTER` to spend less.
- **Cost is list price times measured tokens**, because the Claude API does not return a cost.
- **Some request fields are not accepted.** Every model in this profile rejects `temperature`; `response_format: json_object` has no Claude equivalent; Fable 5.1 and Opus 5.5 reject a forced `tool_choice`. Such fields are dropped, the replay is flagged, and the report lists how many replays were affected.
- The judge must not be one of the candidates. The app refuses a run where it is.

## Run through RouterPlus (real mode)

```sh
MODEL_PROFILE=real
GATEWAY_BASE_URL=...   # from the RouterPlus docs, ending in /v1
GATEWAY_API_KEY=...
JUDGE_BASE_URL=...     # the same gateway, or any OpenAI-compatible endpoint
JUDGE_API_KEY=...
JUDGE_MODEL=...        # not a candidate
LABELER_MODEL=...      # a cheap model is fine
```

```sh
pnpm models:sync    # pulls models and prices from the public catalog into src/generated/model-catalog.json
```

Then pick your incumbent and candidates in `models.config.ts`. Every ID must exist in the synced catalog; the app never guesses a model ID or a price. In this mode replays send `provider.require_parameters`, record `usage.cost` from each response as the real cost, and record the `x-tm-attempts` and `x-tm-dropped-params` headers.

This mode has not been run end to end yet: the trial key used during development had no credit.

## Using the app

With the web app and worker running, create a project and follow the five steps in the sidebar:

1. **Upload logs.** Drop a JSONL file. You see how many records were accepted, skipped as duplicates, or rejected and why.
2. **Traffic map.** Your requests grouped into tasks, with example prompts. Rename a task or merge two that are really the same.
3. **Eval set.** The sampled cases per task. Pin a case you care about or exclude one that should not be tested.
4. **Run models.** Tick the candidates, check the cost estimate, start the run. Progress is per model; a run can be paused and resumed, and finished calls are kept.
5. **Report.** Savings, the per-task table, charts and capacity. Drag the quality bar or turn off strict mode to recompute from stored scores (nothing is re-run). "Review cases" shows the current and candidate answers side by side, where you can override a verdict. "Print / Save as PDF" gives a two-page printout. "Create share link" makes a read-only `/r/<token>` page with numbers and task names only, never prompts or answers.

### Log format

One JSON object per line, either wrapped:

```json
{"id": "1", "timestamp": "2026-12-01T10:00:00Z", "model": "your-model", "request": {"messages": [{"role": "user", "content": "..."}]}, "response": {"choices": [{"message": {"role": "assistant", "content": "..."}}]}, "usage": {"prompt_tokens": 12, "completion_tokens": 5}, "latency_ms": 800}
```

or flat (`model`, `messages`, `output` at the top level). `tools`, `tool_choice`, `response_format` and `temperature` are kept and replayed. `usage`, `timestamp` and `latency_ms` are optional: missing token counts are estimated and marked as estimates, and without timestamps there is no capacity profile.

## Demo data

No real production logs ship with this project. `pnpm demo:seed` writes a **synthetic** log file for a made-up support product:

- four task types: support ticket triage (40%), invoice extraction (25%), order lookup with tools (25%) and open cooking chat (10%), some of it in mixed Hindi and English;
- timestamps over seven days with two daily peaks and quieter weekends;
- requests built from templates plus variation (`src/core/demo/workload.ts`); no public dataset is used;
- answers that are **real model output**: each request is sent once to the active profile's incumbent model, and its answer, token usage and latency are saved as the "log".

```sh
pnpm demo:seed                                 # 5,000 records to data/demo/demo-logs.jsonl
pnpm demo:seed --records 800 --max-usd 9       # smaller, with a spending cap
```

Flags: `--records`, `--out`, `--seed`, `--days`, `--start`, `--concurrency`, `--max-usd` (default 5; the script stops when the spend reaches it). It is safe to stop and re-run: finished records are kept. In mock mode it needs `pnpm mock:gateway` running and costs nothing; in direct mode it calls the Claude API.

The generated logs are synthetic. A report built from them is a demo, not a customer result.

## Scoring

Deterministic checks run first (valid JSON and schema, tool name and arguments, same label, no refusal); a failed check is `worse` with no judge call, and identical answers are `equal`. The rest go to the judge model twice with the answers swapped; if the two calls disagree the result is `equal`. `GET /api/runs/:id/scores` gives each (task, model) its non-inferiority rate, a 95% bootstrap interval and its case count, and `PATCH /api/scores/:id` records a reviewer's override.

`pnpm judge:sanity` checks the judge against 20 hand-labelled pairs and reports agreement. It calls the judge model, so it runs only when you ask.

## Report and exports

`GET /api/runs/:id/report` returns the recommendation per task, savings with a range, latency, a capacity profile and the limitations. Add `?bar=0.9`, `?strict=false` or `?monthlyVolume=100000` to recompute from stored scores. Exports: `/report.md`, `/routing.json` (gateway-neutral), `/routerplus-policies.json` (one RouterPlus routing policy per task) and `/router.ts` (a dependency-free client helper that picks the task, model and API key for a request). Gateway key limits for the capacity check are in `limits.config.ts`.

## Hosting a read-only demo

The app needs a long-running host (SQLite file plus a worker process), not serverless functions. `READ_ONLY_DEMO=true` turns off every write and shows a banner; requests are rate-limited per client. Build with `pnpm build`, then run `pnpm start` and `pnpm worker` side by side with the SQLite file on a persistent disk.

## Limitations

- **The reference is your current model's answer, not ground truth.** A candidate that is right where the current model was wrong can be scored worse. Review cases before acting on a close call.
- **The judge is a model.** It is checked against a small hand-labelled set and every pair is judged twice with the order swapped, but it can still be wrong, and it may favour answers that read like its own.
- **Small tasks get no recommendation.** Fewer than 20 scored cases is reported as insufficient data.
- **Savings are projections.** They use list prices on the run date times measured tokens, scaled from the log window to a month. Prompt caching, batch discounts and negotiated prices are not modelled.
- **Single-turn replay.** A logged request is replayed as it was; multi-step agent loops are not re-executed, so a different tool call is scored but its downstream effect is not.
- **Dropped fields change the test.** Where a model rejects a request field, the replay is not the logged request. The report counts these.
- **The demo is synthetic.** Template-built requests are easier to cluster than real traffic, and the demo numbers say nothing about any real product.
- **The RouterPlus path is untested end to end** (no credit yet); the mock gateway imitates its documented behaviour.

## What I would build next

- **Provider drift monitor.** Re-run the stored eval set on a schedule against the models in production and alert when quality, latency or price moves. Gateways route to the cheapest healthy provider, so the same model name can behave differently from one week to the next.
- **Shadow traffic with rollback.** Send a small share of live requests to the recommended model alongside the current one, score them continuously, move traffic in steps, and switch back automatically if the non-inferiority rate drops below the bar.
- **Provider bake-off.** For a recommended model served by several providers, replay a subset per provider and report price, time to first token and error rate on this workload.

## Commands

```sh
pnpm dev            # web app
pnpm worker         # job worker
pnpm db:migrate     # apply database migrations
pnpm mock:gateway   # local mock gateway (MODEL_PROFILE=mock)
pnpm demo:seed      # write the synthetic demo log file
pnpm models:sync    # pull model prices from the RouterPlus catalog (MODEL_PROFILE=real)
pnpm claude:smoke   # one tiny call per Claude model (MODEL_PROFILE=direct, costs cents)
pnpm judge:sanity   # judge agreement on 20 hand-labelled pairs (calls the judge model)
pnpm typecheck && pnpm lint && pnpm test
```

## Data and privacy

Uploaded logs, the SQLite database and model caches live in `data/`, which is git-ignored. Logs are treated as real user conversations: the app never prints their content to the console or to error messages, only IDs and counts. Share links show numbers and task names only. API keys are read on the server from `.env.local` and never reach the browser.

Project rules for coding agents are in `AGENTS.md`.
