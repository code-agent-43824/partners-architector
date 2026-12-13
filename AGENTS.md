# AGENTS.md

## Project

Partners Architector is a software product for designing, establishing, and developing business partnerships.

Product requirements are defined in `docs/spec/psa-mvp.md` and the technology stack in `docs/decisions/0001-adopt-psa-mvp-spec-and-stack.md`. Implementation is underway (Phase 0; see `HANDOFF.md`). Stay within the adopted spec and stack; record any new durable decision in `docs/decisions/` before relying on it.

## Required workflow

1. Read this file, `README.md`, and `HANDOFF.md` before making changes.
2. Inspect the current repository state and preserve unrelated work.
3. Keep each change narrow, documented, and independently reviewable.
4. Add dependencies, frameworks, or infrastructure only as the adopted spec and the current phase require; anything beyond the adopted stack — or any third-party cloud/external service — needs a decision recorded in `docs/decisions/` first.
5. Add or update tests when application code is introduced.
6. Never commit credentials, tokens, private keys, personal data, production configuration, or generated secrets.

## Collaboration and handoff

Multiple coding agents share this repository and work asynchronously:

- One agent writes the primary application code.
- Watson, the deployment agent, extends the code, fixes bugs, and performs deployment.

Any agent's session can be interrupted at any moment, so every task must stay resumable by another agent. `HANDOFF.md` is the single source of truth for in-flight work; treat anything not recorded there as not started.

1. Before starting a task, write the plan in `HANDOFF.md` and commit it *before* you touch any code.
2. Keep `HANDOFF.md` current as you make progress.
3. When you finish, or have to stop, record the outcome and the exact next step in `HANDOFF.md`, then commit.

## Branching and commits

- Commit directly to `main`. Do not open pull requests or create feature branches unless the owner asks.
- Keep commits small and self-describing so an interrupted task is easy to pick up.

## Source and documentation

- Use UTF-8 and LF line endings.
- Prefer clear, boring, maintainable solutions over speculative abstractions.
- Common project commands (Node 22, pnpm 10) are documented in `CLAUDE.md`.
- Record durable architectural decisions in `docs/decisions/` as ADRs.
- Keep public documentation free of secrets and private operational details.

## Deployment

- Production deployment is automated: a push to `main` runs GitHub Actions (`ci.yml`) which checks, builds the `psa-api`/`psa-web` images and deploys them to the Oracle host via a restricted deploy key. This supersedes the earlier manual-only rule at the owner's explicit request (2026-12-13).
- The production target is the Oracle server; only the `production` GitHub Environment holds its secrets. Do not duplicate credentials in the repository.
- Database migrations are applied by the API container entrypoint on start and must remain idempotent; destructive migrations need a manual `pg_dump` first (the deploy script takes one automatically).
- The product's `deploy/docker-compose.yml` and `deploy/podman/` remain application/runtime configuration (in scope). Server-side deploy logic lives in `deploy/ops/`.
- The deploy script (`deploy/ops/deploy-from-images.sh`) backs up the DB, runs candidate containers against the live database, health-checks them, and only then switches the live pair; on failure the live stack is untouched.

## Licensing

This repository is proprietary despite being public. The `LICENSE` file prohibits use, copying, modification, distribution, and deployment without prior written permission.
