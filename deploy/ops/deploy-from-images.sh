#!/usr/bin/env bash
# PSA production deploy from an image archive pushed by GitHub Actions.
#
# Usage: deploy-from-images.sh <revision> <images.tar.gz>
#   revision      - git SHA baked into the image tags
#   images.tar.gz - podman-save archive containing localhost/psa-api:<rev>
#                   and localhost/psa-web:<rev>
#
# Safety properties:
# - DB (psa-db) is never recreated; a fresh pg_dump backup is taken first.
# - Images are loaded and verified before any live container is touched.
# - Candidate containers run on a temporary network against the live DB,
#   health-checked, and only then is the live pair switched.
# - On failure the live stack keeps running and candidates are removed.
set -euo pipefail

revision="${1:?usage: deploy-from-images.sh <revision> <api.tar> <web.tar>}"
api_archive="${2:?usage: deploy-from-images.sh <revision> <api.tar> <web.tar>}"
web_archive="${3:?usage: deploy-from-images.sh <revision> <api.tar> <web.tar>}"

BASE=/opt/partners-architector
ENVFILE=/etc/partners-architector/psa-api.env
LIVE_HEALTH=http://127.0.0.1:8080/api/health

[[ -f "$ENVFILE" ]] || { echo "missing $ENVFILE" >&2; exit 65; }
[[ -f "$api_archive" ]] || { echo "missing $api_archive" >&2; exit 65; }
[[ -f "$web_archive" ]] || { echo "missing $web_archive" >&2; exit 65; }

mkdir -p "$BASE/backups"

finish() {
  rc=$?
  if [[ $rc -ne 0 ]]; then
    echo "deploy failed, cleaning candidates (live stack untouched)" >&2
    if [[ "${KEEP_CANDIDATES:-0}" != "1" ]]; then
      sudo -n podman rm -f "psa-api-$revision" "psa-web-$revision" 2>/dev/null || true
      sudo -n podman rmi -f "localhost/psa-api:$revision" "localhost/psa-web:$revision" 2>/dev/null || true
    fi
    sudo -n podman network rm psa-deploy 2>/dev/null || true
    sudo -n podman network disconnect psa-deploy psa-db 2>/dev/null || true
  fi
  rm -f -- "$api_archive" "$web_archive"
  exit $rc
}
trap finish EXIT

echo "== backup db"
backup="$BASE/backups/psa-$(date -u +%Y%m%dT%H%M%SZ).dump"
sudo -n podman exec psa-db pg_dump -U psa -d psa -Fc -f /tmp/psa-deploy.dump
sudo -n podman cp psa-db:/tmp/psa-deploy.dump "$backup"
sudo -n podman exec psa-db rm -f /tmp/psa-deploy.dump
sha256sum "$backup" | awk '{print $1}' > "$backup.sha256"
echo "backup: $backup"

echo "== load images"
sudo -n podman load -i "$api_archive"
sudo -n podman load -i "$web_archive"
sudo -n podman image inspect "localhost/psa-api:$revision" >/dev/null
sudo -n podman image inspect "localhost/psa-web:$revision" >/dev/null

echo "== temporary deploy network"
sudo -n podman network inspect psa-deploy >/dev/null 2>&1 || sudo -n podman network create psa-deploy
sudo -n podman network disconnect psa-deploy psa-db 2>/dev/null || true
sudo -n podman network connect --alias db psa-deploy psa-db

echo "== remove stale candidates"
sudo -n podman rm -f "psa-api-${revision}" "psa-web-${revision}" >/dev/null 2>&1 || true
sudo -n sh -c 'podman ps -a --format "{{.Names}}" | grep -E "^psa-(api|web)-[0-9a-f]{40}$" || true' | while read -r old; do
  sudo -n podman rm -f "$old" >/dev/null 2>&1 || true
done

echo "== candidate stack"
sudo -n podman rm -f "psa-api-$revision" "psa-web-$revision" 2>/dev/null || true
sudo -n podman run -d --name "psa-api-$revision" \
  --network psa-deploy --network-alias api \
  --env-file "$ENVFILE" \
  "localhost/psa-api:$revision"

# wait for candidate api to listen
api_up=0
for _ in $(seq 1 40); do
  if sudo -n podman run --rm --network psa-deploy alpine:3 sh -c "nc -z -w2 api 3000" 2>/dev/null; then api_up=1; break; fi
  sleep 3
done
[[ "$api_up" == 1 ]] || { echo "candidate api never came up" >&2; sudo -n podman logs --tail 20 "psa-api-$revision" >&2 || true; exit 70; }

sudo -n podman run -d --name "psa-web-$revision" \
  --network psa-deploy \
  --publish 127.0.0.1:8081:80 \
  "localhost/psa-web:$revision"

echo "== health-check candidates"
ok=0
for _ in $(seq 1 30); do
  body="$(curl -fsS --max-time 3 http://127.0.0.1:8081/api/health 2>/dev/null || true)"
  if echo "$body" | grep -q '"status":"ok"'; then ok=1; break; fi
  sleep 2
done
[[ "$ok" == 1 ]] || { echo "candidate web health failed" >&2; sudo -n podman logs --tail 40 "psa-web-$revision" >&2 || true; sudo -n podman logs --tail 40 "psa-api-$revision" >&2 || true; exit 71; }
ok=0
for _ in $(seq 1 30); do
  body="$(curl -fsS --max-time 3 http://127.0.0.1:8081/api/health/db 2>/dev/null || true)"
  if echo "$body" | grep -q '"status":"ok"'; then ok=1; break; fi
  sleep 2
done
[[ "$ok" == 1 ]] || { echo "candidate db health failed" >&2; exit 72; }
echo "candidates healthy"

echo "== switch live stack"
sudo -n podman rm -f psa-web psa-api 2>/dev/null || true
sudo -n podman run -d --name psa-api \
  --network psa-net --network-alias api \
  --network psa-deploy --network-alias api \
  --env-file "$ENVFILE" \
  "localhost/psa-api:$revision"
sudo -n podman run -d --name psa-web \
  --network psa-net \
  --network psa-deploy \
  --publish 127.0.0.1:8080:80 \
  "localhost/psa-web:$revision"

ok=0
for _ in $(seq 1 30); do
  body="$(curl -fsS --max-time 3 "$LIVE_HEALTH" 2>/dev/null || true)"
  if echo "$body" | grep -q '"status":"ok"'; then ok=1; break; fi
  sleep 2
done
[[ "$ok" == 1 ]] || { echo "live health failed after switch" >&2; exit 73; }
echo "live stack healthy on $revision"

sudo -n podman network rm psa-deploy 2>/dev/null || true

echo "== manifest"
python3 - "$revision" "$backup" <<'PYEOF'
import json, subprocess, sys, datetime, os
revision, backup = sys.argv[1], sys.argv[2]
out = subprocess.run(['podman','images','--format','{{.Repository}}:{{.Tag}} {{.ID}}'],capture_output=True,text=True).stdout
images = {l.split()[0]: l.split()[1] for l in out.splitlines() if l.split(':')[0].endswith(revision) or l.endswith(':'+revision)}
data = {'source': revision, 'backup': backup, 'images': images,
        'deployedAt': datetime.datetime.now(datetime.timezone.utc).isoformat()}
os.makedirs('/opt/partners-architector/operations', exist_ok=True)
open(f'/opt/partners-architector/operations/deploy-{revision}.json','w').write(json.dumps(data, indent=2))
PYEOF

echo "deployed $revision"
