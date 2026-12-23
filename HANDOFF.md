# HANDOFF

Незавершённая работа и точный следующий шаг. Файл перезаписывается; история — в [docs/WORKLOG.md](docs/WORKLOG.md), состояние — в [docs/STATUS.md](docs/STATUS.md).

## В работе

**Прод восстановлен и доработан 2026-12-23** (Владислав/OpenClaw; подробности — в [docs/STATUS.md](docs/STATUS.md) и [docs/JOURNAL.md](docs/JOURNAL.md)): 502 ушёл после restart Caddy в 08:43 UTC, 60-секундные зависания API — после `podman restart psa-web` в 09:23 UTC. Выполнено держателем ключей 16:14–16:27 UTC+3:

1. Исправленный `deploy/ops/deploy-from-images.sh` (коммит `1ea1f5e`) установлен в `/usr/local/bin/deploy-from-images.sh` (0755 root:root; sha256 совпадает с репозиторием: `b2c5de0e935d799cc62053b699f5c292dab3c12a1cc34b5e18c5a7b5b8afa134`).
2. `resolver` в `nginx.conf` не добавлялся — следуя решению из этого HANDOFF.
3. SELinux-контекст Caddy проверен: причина аварии — ручное обновление бинарника и три рестарта в 03:07–03:08 UTC, после которых процесс запустился в `init_t` (подробности в JOURNAL 2026-12-23). Контрольный рестарт сейчас даёт `unconfined_service_t`, новых AVC нет, сайт 200.

Осталось держателю ключей:

- После следующего деплоя проверить скорость `/api/health` (ожидание — единицы-десятки мс, без 60-секундных зависаний).
- При ручной замене бинарника Caddy: перед рестартом `restorecon` на файл бинарника, после старта — `ps -eZ | grep caddy` (контекст должен быть `unconfined_service_t`).

Открытые пункты этапа — в [docs/PLAN.md](docs/PLAN.md).
