# Partners Architector

Software product for designing, establishing, and developing business partnerships.

## Status

Active development. The MVP requirements are specified in [docs/spec/psa-mvp.md](docs/spec/psa-mvp.md); see [HANDOFF.md](HANDOFF.md) for live status. The codebase is a pnpm monorepo. **Phases 0–1 and demo-readiness steps D1–D11 are complete and live:** the product supports partnership cases, guided 30-question sessions, captured and confirmed formulations, PDF/DOCX session protocols, PESP result imports that highlight relevant discussion questions, pre-session partner questionnaires opened by a secret link (ADR 0004), and a divergence summary over partner positions.

Current public deployment: <https://partners-architector.duckdns.org/>. Demo-readiness steps D1–D11 are live, including secret-link partner cabinets and the divergence summary.

## Development

Before making changes, read [AGENTS.md](AGENTS.md) — it defines the working rules for human and coding-agent contributors — and [HANDOFF.md](HANDOFF.md) for in-flight work. Common commands (Node 22, pnpm 10) live in [CLAUDE.md](CLAUDE.md): `pnpm install`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm build`.

### Running locally

- **Full stack (Docker):** `cp deploy/.env.example deploy/.env` (set `POSTGRES_PASSWORD` and `AUTH_JWT_SECRET`), then `docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build` and `… exec api pnpm --filter @psa/api db:seed`; open <http://localhost:8080>. Details and the deploy runbook: [deploy/README.md](deploy/README.md).
- **Front-end dev:** start the database (and API), then `pnpm --filter @psa/web dev` — Vite serves the SPA at :5173 and proxies `/api` to the API at :3000.
- **Committed e2e smoke:** `pnpm test:e2e` starts a disposable database through Docker/Podman Compose or plain Podman, runs migrations + seed, starts the API locally, and asserts auth/CSRF/isolation, partnerships, partners, sessions, scenario capture, sign-offs, versions, structured shares, and protocol assembly. Details: [tests/e2e/README.md](tests/e2e/README.md).

## Deployment

Production deployment is manual and is performed only by Watson on the Oracle server. Do not add or run automated deployment workflows unless the repository owner explicitly changes this rule.

## License

This is publicly visible proprietary software, not open-source software. See [LICENSE](LICENSE). No use, copying, modification, distribution, or deployment is permitted without prior written permission from the copyright holder.
