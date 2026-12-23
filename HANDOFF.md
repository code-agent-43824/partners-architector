# HANDOFF

Незавершённая работа и точный следующий шаг. Файл перезаписывается; история — в [docs/WORKLOG.md](docs/WORKLOG.md), состояние — в [docs/STATUS.md](docs/STATUS.md).

## В работе

**Прод восстановлен 2026-12-23** (Владислав/OpenClaw; подробности — в [docs/STATUS.md](docs/STATUS.md) и [docs/JOURNAL.md](docs/JOURNAL.md)): 502 ушёл после restart Caddy в 08:43 UTC (SELinux-отказ у ранее запущенного процесса Caddy), 60-секундные зависания API — после `podman restart psa-web` в 09:23 UTC. Следующий шаг — держателю ключей: постоянные фиксы (resolver в `nginx.conf`, порядок в скрипте деплоя) и проверка SELinux-контекста Caddy.

Открытые пункты этапа — в [docs/PLAN.md](docs/PLAN.md).
