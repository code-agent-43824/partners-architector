# Partners Architector

Программный продукт для проектирования, создания и развития деловых партнёрств. Кодовое имя — `psa` («Помощник партнёрских сессий»). Требования — [спецификация MVP](docs/spec/psa-mvp.md), этапы — [docs/ROADMAP.md](docs/ROADMAP.md), текущее состояние и адрес прода — [docs/STATUS.md](docs/STATUS.md).

## Разработка

Правила работы — [AGENTS.md](AGENTS.md) (общий свод) и [CLAUDE.md](CLAUDE.md) (команды и особенности проекта). Незавершённая работа — [HANDOFF.md](HANDOFF.md).

Монорепо на pnpm (Node 22, pnpm 10): `pnpm install`, `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:e2e`, `pnpm build`.

### Локальный запуск

- **Весь стек (Docker):** `cp deploy/.env.example deploy/.env` (задать `POSTGRES_PASSWORD` и `AUTH_JWT_SECRET`), затем `docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build` и `… exec api pnpm --filter @psa/api db:seed`; открыть <http://localhost:8080>. Подробности — [deploy/README.md](deploy/README.md).
- **Фронтенд:** поднять базу (и API), затем `pnpm --filter @psa/web dev` — Vite отдаёт SPA на :5173 и проксирует `/api` на API на :3000.
- **E2E-смоук:** `pnpm test:e2e` поднимает одноразовую базу через Docker/Podman Compose или Podman, накатывает миграции и сид, запускает API и проверяет ключевой путь продукта. Подробности — [tests/e2e/README.md](tests/e2e/README.md).

## Документация

- Продукт: [спецификация](docs/spec/psa-mvp.md), [дорожная карта](docs/ROADMAP.md), [решения (ADR)](docs/decisions/), [сценарий демо](docs/demo/demo-script.md).
- Ход работ: [состояние](docs/STATUS.md), [план](docs/PLAN.md), [журнал работ](docs/WORKLOG.md), [журнал знаний](docs/JOURNAL.md), [планы закрытых этапов](docs/plans/).
- Эксплуатация: [развёртывание, резервные копии, учётные записи](deploy/README.md), [вариант Podman](deploy/podman/README.md).

## Деплой

Push в `main` автоматически проверяет код и выкатывает его на прод через GitHub Actions (`.github/workflows/ci.yml`). Как это устроено и как пропустить деплой — в [CLAUDE.md](CLAUDE.md), раздел Deployment; рантайм и операции на хосте — в [deploy/README.md](deploy/README.md).

## Лицензия

Код открыт для просмотра, но не является свободным ПО. См. [LICENSE](LICENSE): использование, копирование, изменение, распространение и развёртывание запрещены без предварительного письменного разрешения правообладателя.
