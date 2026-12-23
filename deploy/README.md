# deploy/

Конфигурация рантайма самохостинга `psa`. Конвейер выкатки на прод — `.github/workflows/ci.yml` вместе со скриптом `ops/deploy-from-images.sh`; как он устроен и кто что делает — в `CLAUDE.md`, раздел Deployment.

## Содержимое

- `docker-compose.yml` — стек: `db` (PostgreSQL 16 + pgvector), `api` (NestJS; при старте применяет миграции), `web` (SPA за nginx, проксирует `/api` на api). На проде перед ним стоит TLS-прокси (Caddy/nginx, спецификация §7.6).
- `.env.example` — скопировать в `deploy/.env` (в git не попадает) и заполнить.
- `db/init/` — SQL первого запуска (включает расширение `vector` на свежем томе).
- `podman/` — вариант Podman + systemd (Quadlet), см. [podman/README.md](podman/README.md).
- `ops/deploy-from-images.sh` — серверная часть автодеплоя. На хосте работает копия, установленная в `/usr/local/bin/`; правка в репозитории начинает действовать только после установки держателем ключей.

## Варианты развёртывания (ADR 0002)

Оба варианта используют одни образы (`apps/api/Dockerfile`, `apps/web/Dockerfile`), один набор переменных окружения и одинаково ждут обратный прокси впереди. При изменении формы рантайма держать их в согласии:

- **Docker Compose** — `docker-compose.yml` (по умолчанию; работает и под `podman compose`). Порядок действий ниже.
- **Podman + systemd (Quadlet)** — `podman/`. Порядок действий — в [podman/README.md](podman/README.md).

Хост Oracle не использует ни один из них напрямую: там контейнеры `psa-db`, `psa-api`, `psa-web` запущены вручную от root, а `psa-api` и `psa-web` пересоздаёт скрипт автодеплоя.

## Автодеплой на хост Oracle

На каждый push в `main` без `[skip ci]` CI собирает образы с тегом-ревизией, копирует их на хост и запускает скрипт. Скрипт:

1. снимает `pg_dump` в `/opt/partners-architector/backups` (с `.sha256`);
2. загружает образы и проверяет, что оба тега на месте;
3. поднимает кандидатов `psa-api-<sha>` и `psa-web-<sha>` на временной сети `psa-deploy` против живой базы (веб-кандидат — на `127.0.0.1:8081`) и проверяет `/api/health` и `/api/health/db`;
4. только после этого заменяет живые `psa-api` и `psa-web` (веб — на `127.0.0.1:8080`) и проверяет здоровье;
5. пишет манифест в `/opt/partners-architector/operations/deploy-<sha>.json`.

`psa-db` скрипт не пересоздаёт. Переменные окружения API на хосте — `/etc/partners-architector/psa-api.env`. `KEEP_CANDIDATES=1` оставляет упавших кандидатов для разбора. Известные расхождения скрипта с прежней ручной схемой — в `docs/JOURNAL.md` (2026-12-13).

## Резервные копии базы на Oracle

Хост держит резервные копии PostgreSQL вне репозитория:

- Скрипт: `/opt/partners-architector/bin/backup-db.sh` (владелец root, режим `0750`).
- Каталог: `/opt/partners-architector/backups` (владелец root, режим `0700`).
- Расписание: `/etc/cron.d/partners-architector-db-backup`, ежедневно в 02:17 UTC.
- Формат: `pg_dump --format=custom --no-owner --no-acl` из живого контейнера `psa-db`, атомарно записывается как `psa-YYYYMMDDTHHMMSSZ.dump` вместе с `.sha256`.
- Хранение: файлы старше 14 дней скрипт удаляет.

Резервные копии — операционные артефакты: не коммитить, не класть в архивы релизов, не вставлять в чаты. Скрипт сам читает имя базы и пользователя из запущенного `psa-db` и не печатает пароли и `DATABASE_URL`.

### Проверочное восстановление

Никогда не восстанавливать в живой `psa-db`, если владелец явно не попросил о восстановлении после аварии. Проверочное восстановление — в отдельный временный контейнер:

```sh
BACKUP_DIR=/opt/partners-architector/backups
BACKUP=$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'psa-*.dump' -printf '%T@ %f\n' | sort -n | tail -1 | awk '{print $2}')

cd "$BACKUP_DIR"
sha256sum -c "$BACKUP.sha256"

TEST="psa-restore-test-$(date -u +%Y%m%d%H%M%S)"
RESTORE_PASSWORD="$(openssl rand -hex 24)"

podman run -d --rm --name "$TEST" --network psa-net \
  -e POSTGRES_USER=psa_restore \
  -e POSTGRES_PASSWORD="$RESTORE_PASSWORD" \
  -e POSTGRES_DB=psa_restore \
  -v "$BACKUP_DIR:/backups:ro" \
  docker.io/pgvector/pgvector:pg16

for i in $(seq 1 45); do
  podman exec "$TEST" pg_isready -U psa_restore >/dev/null 2>&1 && break
  sleep 1
done

podman exec "$TEST" sh -lc 'createdb -U "$POSTGRES_USER" "$POSTGRES_DB" 2>/dev/null || true'
podman exec "$TEST" pg_restore -U psa_restore -d psa_restore --no-owner --no-acl "/backups/$BACKUP"

SQL="analyze; select concat(relname, chr(61), n_live_tup) from pg_stat_user_tables order by relname;"
podman exec psa-db sh -lc "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -Atc \"$SQL\"" | sort
podman exec "$TEST" sh -lc "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -Atc \"$SQL\"" | sort

podman rm -f "$TEST"
```

Два списка счётчиков должны совпасть. Если не совпали — оставить временный контейнер для разбора и не трогать живую базу, пока причина не ясна.

### Шифрование диска

Результат проверки от 2026-07-02 — в `docs/JOURNAL.md`: изнутри гостевой ОС слоя LUKS/dm-crypt для тома базы не видно; шифрование блочного тома OCI проверяется только в консоли OCI.

## Проверка здоровья на хосте Oracle

На хосте работает локальная проверка публичного адреса по cron:

- Скрипт: `/opt/partners-architector/bin/health-check.sh` (владелец root, режим `0750`).
- Каталог журнала и состояния: `/opt/partners-architector/health` (владелец root, режим `0700`).
- Журнал: `/opt/partners-architector/health/health-check.log` (режим `0600`).
- Расписание: `/etc/cron.d/partners-architector-health-check`, каждые 5 минут.
- Что проверяет с хоста: SPA `/`, `/api/health` и `/api/health/db` на `https://partners-architector.duckdns.org`.
- Поведение при сбоях: каждый запуск пишется в журнал; после 3 неудачных запусков подряд скрипт пишет в journald заметную запись с тегом `partners-architector-health` и подсказкой о перезапуске; после восстановления — запись о восстановлении.

Мониторинг намеренно локальный: без внешних сервисов оповещения, вебхуков и секретов. Полезные команды:

```sh
tail -50 /opt/partners-architector/health/health-check.log
journalctl -t partners-architector-health -n 50 --no-pager
systemctl is-active crond
```

## Развёртывание через Docker Compose

Из корня репозитория, с `COMPOSE="docker compose --env-file deploy/.env -f deploy/docker-compose.yml"`:

1. `cp deploy/.env.example deploy/.env`, затем задать как минимум:
   - `POSTGRES_PASSWORD` — стойкое значение.
   - `AUTH_JWT_SECRET` — длинная случайная строка (например, `openssl rand -hex 32`). Нужна даже для запуска одного `db`: compose подставляет переменные и в сервис `api`.
   - `AUTH_COOKIE_SECURE` — `true` за TLS (прод), `false` для тестового развёртывания по HTTP.
   - Необязательно `AUTH_REGISTRATION_CODE` — если задан, самостоятельная регистрация `POST /auth/register` требует этот общий код. На публичных хостах задавать.
   - Необязательно `AUTH_ADMIN_EMAIL` / `AUTH_ADMIN_PASSWORD` — для создания администратора при первом запуске.
2. `$COMPOSE up -d --build` — собирает и запускает db, api (сам применяет миграции), web.
3. `$COMPOSE exec api pnpm --filter @psa/api db:seed` — загрузить 30 блоков и справочник носителей (идемпотентно; один раз).
4. Открыть `http://<host>:${WEB_PORT:-8080}` — зарегистрироваться или войти архитектором.
5. `$COMPOSE logs -f api` / `$COMPOSE ps` — проверить состояние; `$COMPOSE down` — остановить (`down -v` удаляет и том с базой).

Где есть Docker/Podman Compose или Podman, кроме обычных проверок стоит прогнать `pnpm test:e2e`: он создаёт одноразовую базу, накатывает миграции и сид, запускает API, проверяет ключевой путь и всё убирает за собой. CI запускает его на каждый push, и без него деплой не начинается.

### Заметки

- **TLS:** на проде TLS завершается на обратном прокси (Caddy/nginx) перед `web`, и `AUTH_COOKIE_SECURE=true`. В этом каталоге прокси нет.
- **Логи Podman на Oracle:** при пересоздании контейнеров не оставлять драйвер логов `journald` — `conmon` пишет stderr контейнера с приоритетом 3, и обычные сообщения PostgreSQL, nginx и Prisma при старте попадают в `journalctl -p err..alert` при здоровом стеке. Использовать файловые логи, например `--log-driver=k8s-file --log-opt max-size=10mb`, сохраняя имена контейнеров, порты, тома, политику перезапуска и маршрутизацию Caddy; убедиться, что `podman logs <container>` работает. Не пересоздавать контейнер только ради чистоты журнала.
- **Проверки после пересоздания на Oracle:** `podman ps`, локальные проверки здоровья, публичные HTTPS-адреса, редирект HTTP→HTTPS и `journalctl -b -p err..alert`.
- **Сети с перехватом TLS:** если сборка идёт через прокси, перехватывающий TLS, загрузкам пакетов внутри контейнера нужен его CA — передать через `NODE_EXTRA_CA_CERTS` при сборке. Не коммитить.
- **Секреты** не попадают в репозиторий; только в `deploy/.env` (в git не попадает).
