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

## Check

```sh
pnpm typecheck
pnpm lint
pnpm test
```

## Data

Uploaded logs, the SQLite database and model caches live in `data/`, which is git-ignored. Logs are treated as real user conversations: the app never prints their content, only IDs and counts.
