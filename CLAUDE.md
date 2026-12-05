This file provides guidance to agents when working with code in this repository.

## Commands

```bash
npm run dev:example     # full app against examples/store, offline (mock AWS creds, plan -refresh=false); UI on :5173
TF_DIR=/path/to/tf npm run dev   # against your own Terraform (uses your shell's AWS credentials)
npm run dev:readonly    # READ_ONLY=1: reads .tf files only, no terraform/git/gh/claude, no credentials
npm test                # vitest run (tests live in test/*.test.ts)
npx vitest run -t "name"   # single test by name
npm run typecheck       # tsc --noEmit; CI runs typecheck then test (Node 22)
```

First run needs `terraform -chdir=examples/store init`. `scripts/make-fixtures.sh` regenerates the example state and `test/fixtures/` (needs `uv` to run moto); the committed `terraform.tfstate` is fake and is what makes the example work offline.

Env vars: `TF_DIR`, `TF_PLAN_ARGS`, `READ_ONLY`, `CLAUDE_EDIT_MODEL` (default `sonnet`), `CLAUDE_SUMMARY_MODEL` (default `haiku`), `API_PORT` (default 8787).

## Architecture

Three layers, one process pair: Vite serves `src/web` (React + React Flow + ELK layout) on :5173 and proxies `/api/*` to a Hono server (`src/server`) on 127.0.0.1:8787.

- **`src/core`**: pure, no I/O, and covered by most of the tests. Turns `terraform show -json` plan output (`PlanJson`) into a `Graph` (`graph.ts`, edges come from configuration references), assesses risk (`risk.ts`, with `rules/aws.ts` tables and `cost.ts` price estimates), renders the markdown report (`report.ts`), and defines `Intent` (`types.ts`, `intent.ts`) — the edits made on the canvas. `static.ts` / `architecture.ts` / `view.ts` build the read-only and "Architecture" (merged service icons inside VPC/AWS boundaries) views.
- **`src/server`**: all side effects. `terraform.ts` (plan only, never apply), `agent.ts` (shells out to `claude -p`), `github.ts` (git branch, commit, push, `gh pr create`), `static.ts` (parse `.tf` via hcl2json for read-only mode), `exec.ts`. `change-session.ts` is the Change session (see `GLOSSARY.md`): it owns the lifecycle and the single in-memory session (base branch, `canvas/<time>` branch, intents, last report), one change and one call at a time. Git runs for real inside it; the Terraform plan, the agent and the pull request host are passed in as `ChangePorts`, which is what `test/change-session.test.ts` fakes (it uses a real temp git repo). `index.ts` only wires routes to it.
- **`src/web`**: canvas, inspector, change panel; talks to the API via `api.ts`.

Request flow for a change, each step a method of the Change session: `POST /api/apply-intent` = `begin` (assert clean git tree, create branch, `toPrompt` the intents, Claude edits the Terraform) → `POST /api/plan` = `review` (terraform plan, `buildGraph`, `assessRisk`, model-written summary) → `POST /api/pr` = `openPr` (report becomes the PR body, then back to base branch; safe to retry if the push or `gh` fails) or `POST /api/discard` = `discard` (deletes the branch). A call made while another is running gets 409.

## Invariants to preserve

- Risk levels come only from `plan`, `graph` and `rule` sources; every reason carries its source. The model only rewords findings in `summarize` and must not add facts. Keep the report honest that it explains a plan, not an apply.
- Never run `terraform apply`. The edit agent gets only `Read,Edit,Write,Glob,Grep`; the summary agent gets no tools.
- `claude` is invoked with `--setting-sources project,local` plus strict-MCP/no-slash-commands/no-persistence flags so a user's own plugins and hooks don't change results (`agent.ts`).
- Read-only mode is a permission enforced in the server: non-GET `/api/*` returns 403, and the `/api/graph` path must not call terraform. In this mode `index.ts` never builds the Change session, so no adapter that runs a command is wired. Any new endpoint that executes anything or writes must be unreachable in this mode.
- The server binds to 127.0.0.1 only. Icons are served from the `aws-icons` package at run time, not copied into the repo.
