@AGENTS.md

# CLAUDE.md

The line above is an import: Claude Code reads only this file when it exists, so the import is what
brings in `AGENTS.md` — the owner's shared rules, copied unchanged from
`code-agent-43824/coding-rules`. Nothing from them is restated here; this file holds only what is
specific to this repository. Update the rules with the `install.sh` from that repository.

## The project

Partners Architector (product codename `psa`, "Partner Session Assistant") — a product for
designing, establishing, and developing business partnerships. A pnpm monorepo: `apps/web`
(React + Vite), `apps/api` (NestJS + Prisma), `packages/shared`; PostgreSQL with pgvector.

- The authoritative product specification is `docs/spec/psa-mvp.md`; the stack is fixed by
  `docs/decisions/0001-adopt-psa-mvp-spec-and-stack.md`. Product direction and stage order live in
  `docs/ROADMAP.md`; current state in `docs/STATUS.md`.
- The repository is public but proprietary: `LICENSE` forbids use, copying, modification,
  distribution, and deployment without the owner's written permission. Keep public documentation
  free of private operational details as well as secrets.

## Commands

Node 22, pnpm 10 (`packageManager` in `package.json`). From the repository root:

- `pnpm install` — dependencies (CI uses `pnpm install --frozen-lockfile`).
- `pnpm lint` / `pnpm lint:fix` — ESLint across the monorepo.
- `pnpm format:check` / `pnpm format` — Prettier. Markdown is deliberately not formatted (`.prettierignore`).
- `pnpm typecheck` — TypeScript per workspace.
- `pnpm test` — Vitest. One file: `pnpm vitest run <path>`; one test: add `-t '<name>'`.
- `pnpm build` — build every workspace that defines a build.
- `pnpm test:e2e` — the API smoke suite (`tests/e2e/run.mjs`); needs Docker Compose, Podman Compose, or Podman.
- Database integration tests run only with `TEST_DATABASE_URL` set; without it they are skipped.

Done check: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm build`. CI
(`.github/workflows/ci.yml`) runs the same, plus the integration tests against a throwaway database and,
in a parallel job, `pnpm test:e2e`; production is deployed only if both jobs pass.

Full stack locally: `cp deploy/.env.example deploy/.env` (set `POSTGRES_PASSWORD`,
`AUTH_JWT_SECRET`), then `docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build`
and `… exec api pnpm --filter @psa/api db:seed`. Front-end dev: `pnpm --filter @psa/web dev` (Vite
proxies `/api` to :3000). Runbook: `deploy/README.md`.

In this ephemeral cloud environment: start the Docker daemon first (`dockerd &`); behind the
TLS-intercepting proxy an image build needs the proxy CA via `NODE_EXTRA_CA_CERTS` — never commit it.

## Deployment

- A push to `main` deploys to production. `ci.yml` runs the checks, builds the `psa-api` and
  `psa-web` images with the commit SHA as the tag, copies them to the Oracle host, and runs
  `/usr/local/bin/deploy-from-images.sh` there. Secrets live only in the `production` GitHub
  Environment. Any agent may deploy this way; a green push is the deploy (AGENTS.md §6).
- Skip-deploy marker: `[skip ci]` in the commit message. It is GitHub's own marker, so it skips the
  whole workflow, checks included. Use it only on commits that change nothing but documentation or
  agent instructions, and never push such a commit on top of unpushed code commits — push the code
  first, or the code goes unchecked and undeployed.
- Manual work on the server is done only by the agent that holds its keys. Claude cloud sessions
  hold none and do not touch the server. The last recorded holder of that role is
  Vladislav/OpenClaw (2026-12-23).
- `deploy/ops/deploy-from-images.sh` is the repository copy; the server runs the copy installed at
  `/usr/local/bin/`. A change to the repository copy takes effect only once the key holder installs it.
- After a deploy, verify: the `deploy-production` job log (not just its badge) and
  `https://partners-architector.duckdns.org/` plus `/api/health` returning 200.

## Version discipline

There is no product version number (`package.json` stays `0.0.0`). A release is identified by the
git SHA it was built from: images are tagged `localhost/psa-api:<sha>` and `localhost/psa-web:<sha>`.

## What the code does not show

- The exported document is a "partnership session protocol" in every user-facing string, but the API
  paths (`/agreement`), the `Agreement*` symbols and the `agreement` database enum value keep the old
  name on purpose (ADR 0003). Renaming them changes a public contract (AGENTS.md §5).
- Migrations are applied by the API container entrypoint (`prisma migrate deploy`) on every start,
  so a merged migration reaches production on the next push. Keep them additive; a migration that
  drops or rewrites data needs the owner's go-ahead (§5). The deploy script takes a `pg_dump`
  before switching containers.
- `QUESTION_SET_VERSION` (`apps/api/src/seed/questions.ts`) must be bumped whenever the 30 question
  texts change: existing sessions keep the texts they were created with, new sessions take the new set,
  a questionnaire stays on the set its case was created with (`partnership.question_set_version`),
  and the base seed has to be rerun on the server.
- Links between blocks have no list of their own: `apps/web/src/lib/relatedBlocks.ts` reads the
  references «№ N» and «№ N–M» from the question texts, so rewording a question can add or drop a link.
  In a block's wording and rationale only «блок № N» and «вопрос № N» count.
- `apps/api/Dockerfile` installs Chromium with a pinned `playwright-core@<version>`; it must equal the
  `playwright-core` version in `apps/api/package.json`.
- The web app supports Safari 14 and later: that is Vite's default build target, `vite.config.ts` sets
  none, and a Vite upgrade may raise it. Vite rewrites syntax only: newer methods (`Array.prototype.at`)
  and regular expression features reach the browser as written. A lookbehind (Safari 16.4+) leaves the
  whole site blank; CI fails if the bundle contains one.
- `client_max_body_size` in `apps/web/nginx.conf` must stay above `MAX_TEST_IMPORT_BYTES` in the API, or
  nginx rejects a test report before the API sees it.
- `db:seed:demo` (`apps/api/src/seed/demo.run.ts`) recreates the demo case and sets the demo
  account's password and role. Never point it at a real account; on production the demo case
  belongs to the administrator and must not be reset with this CLI.
- The partner cabinet is authorised only by the secret token in its URL (ADR 0004). The exception
  filter masks it in logs (`redactPath`), and so does the access log format in `apps/web/nginx.conf`;
  any new logging of request paths must do the same.
- The protocol of a completed session is served from the snapshot in `session_protocol`, stored on
  completion; completing again moves the previous one to `earlier_protocol`. Old snapshots keep the shape they were stored with, so a new field in
  `AgreementDocument` must be optional for every reader. Sessions completed before the table existed
  have no snapshot and are assembled from the current data.
- Anything that changes a block goes through `ScenarioService.inOpenSession`: it writes to the session's
  row, and that is what a simultaneous completion collides with. A change made past it can be accepted
  and yet be missing from the stored protocol.
- The principles in the protocol come from a code constant (`apps/api/src/seed/principles.ts`), not
  from the database.

## Settled decisions

Made by the owner; do not reopen them (AGENTS.md §8).

- Build in this repository; the product codename stays `psa`. The repository is not renamed.
- AI and speech recognition (stages 7–8) use only the customer's self-hosted, OpenAI-compatible
  endpoint — no third-party cloud LLMs or aggregators (spec SEC-4). No LLM runs on the development
  server; a dedicated server will be provided for those stages.
- Two deploy targets are kept in sync: Docker Compose and Podman (ADR 0002).
- A partnership has at most 5 partners (hard cap on add — wider than the spec's 2–4). The minimum of
  2 is checked only when a session starts, so a partnership may temporarily have 0–1.
- A clause version is snapshotted on the transition to "agreed", on an explicit "save version", and
  before a rollback — not on autosave, which would create too many versions.
- The product assists the architect; it does not generate the partnership agreement or a draft of it
  (ADR 0005, which supersedes that direction in ADR 0003). The wording and the agreement stay with the
  architect. The export is called a "partnership session protocol"; the protocol and the legalization
  checklist stay, being routine. AI drafting and rephrasing (FR-10.1, FR-10.2) is an open question:
  neither remove nor build it before the owner decides.
- Partner cabinets open by a secret link without login (ADR 0004).
- Development was re-sequenced around the demo: protocol assembly and PDF/DOCX export were pulled
  forward; the Gritz calculator (stage 2) and the authority matrix (stage 3) come after the demo
  feedback. Until the calculator exists, block №5 takes shares manually.
- The PESP test's question bank, scoring, thresholds and verdicts belong to its authors and never
  enter the repository; the product only imports and displays results. The methodology workbook
  («Шаблон партнёрского соглашения») is proprietary and is not committed either.
- In the protocol the shares table is rendered inside section №5, not after the 30 blocks as the
  spec's DOC-1 lists it — for readability.
- Production deploys automatically on push to `main` (owner's request, 2026-12-13); this replaced
  the earlier manual-only rule.

## Departures from AGENTS.md

- Historical documents stay in their original language, though project documentation is in Russian
  (§10): the ADRs in `docs/decisions/`, the plans of finished stages in `docs/plans/` (partly in
  English), and the `docs/WORKLOG.md` entries before 2026-12-13, moved there verbatim from the old
  `HANDOFF.md`.
  Translating about 190 KB of release records risks distorting the facts they hold. New documents
  and new entries are written in Russian.

## Owner review

The owner has not defined a manual review or a pause between stages (AGENTS.md §13). Ask before
assuming one.
