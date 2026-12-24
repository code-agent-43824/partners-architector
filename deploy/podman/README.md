# deploy/podman/ — вариант Podman + systemd (Quadlet)

Вариант развёртывания на Podman (ADR 0002) для хостов без Docker. Те же OCI-образы и переменные окружения, что у варианта Docker Compose (`../docker-compose.yml`); здесь контейнерами управляет systemd через Quadlet, поэтому они переживают перезагрузку без отдельной службы перезапуска. Как устроен прод на хосте Oracle — в [../README.md](../README.md).

Юниты (для rootful-режима ставятся в `/etc/containers/systemd/`):

- `psa.network` — частная сеть `psa`.
- `psa-db.container` — PostgreSQL 16 + pgvector, том `psa_pgdata`.
- `psa-api.container` — API на NestJS (при старте применяет миграции).
- `psa-web.container` — nginx отдаёт SPA и проксирует `/api` на `psa-api`; опубликован на `127.0.0.1:8080` для обратного прокси хоста.

## Порядок действий (rootful)

Из checkout'а `main` на хосте:

1. **Секреты** — создать `/etc/partners-architector/psa.env` (режим `600`, не в репозитории) с переменными из [`../.env.example`](../.env.example): `POSTGRES_USER=psa`, `POSTGRES_PASSWORD=…`, `POSTGRES_DB=psa`, `DATABASE_URL=postgresql://psa:…@db:5432/psa`, `AUTH_JWT_SECRET=…`, `AUTH_COOKIE_SECURE=true` (за TLS) `AUTH_REGISTRATION_CODE=…` (на публичном хосте обязательно: без него регистрация открыта всем) и при необходимости `AUTH_ADMIN_EMAIL` / `AUTH_ADMIN_PASSWORD`. Как завести архитектора — в [../README.md](../README.md), раздел «Учётные записи».
2. **Собрать образы** (контекст сборки — корень репозитория):
   ```sh
   podman build -f apps/api/Dockerfile -t localhost/psa-api:latest .
   podman build -f apps/web/Dockerfile -t localhost/psa-web:latest .
   ```
3. **Установить юниты**: скопировать `psa.network` и три файла `*.container` в `/etc/containers/systemd/`, затем `systemctl daemon-reload`.
4. **Запустить**: `systemctl start psa-web` (через `Requires=` подтянет `psa-api` → `psa-db`). Автозапуск при загрузке включается через `[Install] WantedBy=`, как только `daemon-reload` сгенерирует службы.
5. **Один раз загрузить сид**: `podman exec psa-api pnpm --filter @psa/api db:seed`.
6. **Обратный прокси**: направить Caddy на веб-контейнер, например
   ```
   partners-architector.duckdns.org {
       reverse_proxy 127.0.0.1:8080
   }
   ```
   Caddy сам получает HTTPS-сертификат и перенаправляет HTTP→HTTPS.
7. **Проверить**: `https://<host>/` → 200, `/api/health` и `/api/health/db` → `{"status":"ok"}`, HTTP → 308.

Обновление: пересобрать образ(ы), затем `systemctl restart psa-api psa-web` (API при старте снова применяет миграции). При любом изменении формы рантайма держать этот вариант в согласии с `../docker-compose.yml` (ADR 0002).

> Быстрая альтернатива без systemd: `podman compose -f ../docker-compose.yml …` запускает вариант Compose прямо под Podman. Юниты Quadlet выше — управляемая, переживающая перезагрузку форма для прода.
