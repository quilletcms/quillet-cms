#!/usr/bin/env bash
# Installs the chart into a throwaway kind cluster with an image already built,
# first against a Mongo that is not there, upgrades it, and makes and recovers
# an account with registration closed.
# `chart-check.sh` lints and renders the chart; only an install proves the
# hooks, the probes and the image agree — a first `helm install` once timed out
# on a migrate hook whose ServiceAccount did not exist yet, and every render
# looked right. Needs docker, kind, kubectl and helm. Not part of `npm test`.
set -euo pipefail
cd "$(dirname "$0")/.."

# The same guard as the image smoke: `set -e` catches an assertion that fails,
# and only a count catches the script reaching its last line having skipped one.
CHECKS=0
EXPECTED_CHECKS=12
ok() { CHECKS=$((CHECKS + 1)); }

TAG=${TAG:-quillet:local}
CLUSTER=${CLUSTER:-quillet-install-smoke}
# The local end of the port-forward. Loopback only, and checked free first, so
# the smoke never answers on a port something else owns.
PORT=${PORT:-18080}
# How long `helm install` and `helm upgrade` may wait. Five minutes covers a
# first pull of nothing (the image is loaded) and a cold Mongo; a shorter value
# is only for proving a known failure quickly.
HELM_TIMEOUT=${HELM_TIMEOUT:-5m}
RELEASE=quillet
CH=charts/quillet
# The datastores' images, loaded into the node like the CMS image, so a run
# does not depend on the node reaching a registry.
STORE_IMAGES=(mongo:7.0 redis:7-alpine)

# The tools' versions first, so a failed run's log says what it ran on.
kind version
kubectl version --client
helm version --short

if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  echo "port $PORT is in use; set PORT to a free one"; exit 1
fi
# The cluster is deleted on exit, so it must be one this run creates. A cluster
# already under that name is refused before the trap is armed, never removed.
if kind get clusters 2>/dev/null | grep -qx "$CLUSTER"; then
  echo "a kind cluster named $CLUSTER already exists; delete it with \`kind delete cluster --name $CLUSTER\` or set CLUSTER to another name"
  exit 1
fi

# A kubeconfig of its own, so kind never rewrites the current context of the
# machine's, and every call names the one context it may talk to besides.
WORK=$(mktemp -d)
export KUBECONFIG="$WORK/kubeconfig"
CTX="kind-$CLUSTER"
k() { kubectl --context "$CTX" "$@"; }
h() { helm --kube-context "$CTX" "$@"; }
PF_PID=

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ] && kind get clusters 2>/dev/null | grep -qx "$CLUSTER"; then
    echo "--- pods and jobs"; k get pods,jobs -o wide 2>&1 || true
    echo "--- recent events"; k get events --sort-by=.lastTimestamp 2>&1 | tail -40 || true
    echo "--- pods described"; k describe pods 2>&1 || true
    echo "--- migrate job events"; k get events --field-selector involvedObject.name="$RELEASE-migrate" 2>&1 || true
    echo "--- migrate job log"; k logs "job/$RELEASE-migrate" --all-containers 2>&1 | tail -40 || true
    echo "--- deployment log"; k logs "deploy/$RELEASE" --all-containers 2>&1 | tail -40 || true
  fi
  [ -z "$PF_PID" ] || { kill "$PF_PID" 2>/dev/null; wait "$PF_PID" 2>/dev/null; } || true
  kind delete cluster --name "$CLUSTER" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

# 1. The cluster, with the images loaded so nothing is pulled from a registry
# inside it. The datastores' images are pulled here first if this machine has
# never had them; CI's image job already has.
kind create cluster --name "$CLUSTER" --wait 120s
kind load docker-image "$TAG" --name "$CLUSTER"
for image in "${STORE_IMAGES[@]}"; do
  docker image inspect "$image" >/dev/null 2>&1 || docker pull "$image" >/dev/null
  # Docker's containerd image store keeps a pulled image as its multi-platform
  # index with only this machine's platform inside, and `kind load docker-image`
  # asks for every platform the index names, so there it fails. Saving the one
  # platform to an archive loads on either store.
  if ! kind load docker-image "$image" --name "$CLUSTER" 2>/dev/null; then
    docker save --platform "linux/$(docker version -f '{{.Server.Arch}}')" -o "$WORK/image.tar" "$image"
    kind load image-archive "$WORK/image.tar" --name "$CLUSTER"
    rm -f "$WORK/image.tar"
  fi
done

# 2. Mongo as a one-member replica set, and Redis.
k apply -f scripts/chart-install/datastores.yaml
k rollout status deploy/mongo --timeout 180s
k rollout status deploy/redis --timeout 180s
# The Service routes `mongo:27017` to the pod a moment after the pod turns
# Ready. Until it does, mongod cannot find itself in the configuration and
# refuses it ("No host described in new configuration … maps to this node"),
# leaving nothing behind, so the call is repeated until it is accepted. A
# runner is quick enough to ask in that moment; the first run on one did.
INITIATED=
for _ in $(seq 1 60); do
  if INITIATE_SAID=$(k exec deploy/mongo -- mongosh --quiet --eval \
    "rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: 'mongo:27017' }] })" 2>&1); then
    INITIATED=yes
    break
  fi
  sleep 1
done
[ -n "$INITIATED" ] || { echo "the replica set was never initiated: $INITIATE_SAID"; exit 1; }
for _ in $(seq 1 60); do
  [ "$(k exec deploy/mongo -- mongosh --quiet --eval 'db.hello().isWritablePrimary')" = "true" ] && break
  sleep 1
done
[ "$(k exec deploy/mongo -- mongosh --quiet --eval 'db.hello().isWritablePrimary')" = "true" ] \
  || { echo "the replica set never elected a primary"; exit 1; }

# 3. The Secret an operator brings, with fresh keys every run.
k create secret generic quillet-secrets \
  --from-literal=MONGO_URI='mongodb://mongo:27017/quillet?replicaSet=rs0' \
  --from-literal=REDIS_URL='redis://redis:6379/0' \
  --from-literal=SESSION_SECRET="$(openssl rand -hex 32)" \
  --from-literal=WEBHOOK_SECRET_KEY="$(openssl rand -base64 32)" >/dev/null

# 4. A Mongo the pods cannot reach, before the one they can. The migration
# looks for Mongo with a budget of its own and gives up inside the hook's
# deadline, so the Job fails with its pod, and its log says why. It used to try
# for five minutes with nothing written, and the deadline, at two, deleted the
# pod: an operator whose replica set advertised a name that did not resolve was
# left with an empty log and then with none.
IMAGE=(--set image.repository="${TAG%:*}" --set image.tag="${TAG##*:}" --set image.pullPolicy=Never)
k create secret generic quillet-unreachable \
  --from-literal=MONGO_URI='mongodb://mongo-that-is-not-there:27017/quillet?replicaSet=rs0' \
  --from-literal=REDIS_URL='redis://redis:6379/0' \
  --from-literal=SESSION_SECRET="$(openssl rand -hex 32)" \
  --from-literal=WEBHOOK_SECRET_KEY="$(openssl rand -base64 32)" >/dev/null
helm dependency build "$CH" >/dev/null
# A timeout shorter than the hook's deadline. Some Helm versions return as
# soon as the hook's Job fails and some wait the timeout out; either way the
# Job has failed by the wait below, by itself or, for a migration that never
# gives up, at its deadline, which deletes its pod. The log is what tells the
# two apart.
if HELM_SAID=$(h install "$RELEASE" "$CH" "${IMAGE[@]}" --set existingSecret=quillet-unreachable \
  --set config.baseUrl=http://localhost:8080 --wait --timeout 100s 2>&1); then
  echo "the install succeeded against a Mongo that is not there"; exit 1
fi; ok
k wait --for=condition=failed "job/$RELEASE-migrate" --timeout 60s >/dev/null \
  || { echo "the migration against an unreachable Mongo never failed; helm said: $HELM_SAID"; exit 1; }
WHY=$(k logs "job/$RELEASE-migrate" 2>&1 || true)
grep -q '"event":"mongo.unreachable"' <<<"$WHY" && grep -q '"event":"migrate.failed"' <<<"$WHY" \
  || { echo "the failed migration's log does not say why: ${WHY:-nothing}; helm said: $HELM_SAID"; exit 1; }; ok
# What an operator does next: remove the failed release, which a second
# install under the same name would be refused for, and install again. The
# hook's leftovers are replaced by the next install.
h uninstall "$RELEASE" >/dev/null
k delete secret quillet-unreachable >/dev/null

# 5. The first install: the step that timed out on the migrate hook. Its notes
# are the only place the closed-registration instructions are ever rendered.
NOTES=$(h install "$RELEASE" "$CH" "${IMAGE[@]}" \
  --set existingSecret=quillet-secrets --set config.baseUrl=http://localhost:8080 \
  --set config.authRegistration=closed --wait --timeout "$HELM_TIMEOUT"); ok
grep -q 'admin.js user create' <<<"$NOTES" || { echo "the install notes do not name the account command"; exit 1; }; ok

# 6. An upgrade, for the pre-upgrade run of the same hook.
h upgrade "$RELEASE" "$CH" --reuse-values --wait --timeout "$HELM_TIMEOUT" >/dev/null; ok

# 7. The release's ServiceAccount is an ordinary resource and stays; the hook's
# is cleaned up once the Job succeeds.
k get serviceaccount "$RELEASE" >/dev/null; ok
if k get serviceaccount "$RELEASE-migrate" >/dev/null 2>&1; then
  echo "the hook's ServiceAccount outlived the hook"; exit 1
fi; ok

# 8. Registration is closed, so the account is made in the container.
k port-forward "svc/$RELEASE" "$PORT:80" >/dev/null 2>&1 &
PF_PID=$!
for _ in $(seq 1 30); do
  curl -sf "http://localhost:$PORT/readyz" >/dev/null 2>&1 && break
  sleep 1
done
URL="http://localhost:$PORT"
EMAIL=install-smoke@example.com
# Throwaways made for this run, handed to the command on its standard input,
# as a script with no terminal would: `printf` is a shell builtin, so the
# password is on no process's command line.
FIRST=$(openssl rand -hex 8); SECOND=$(openssl rand -hex 8)
# The status code of a JSON POST, and nothing else.
post() { curl -s -o /dev/null -w '%{http_code}' -X POST "$URL$1" -H 'content-type: application/json' -d "$2"; }
login() { post /api/v1/auth/login "{\"email\":\"$EMAIL\",\"password\":\"$1\"}"; }
admin() { printf '%s\n' "$1" | k exec -i "deploy/$RELEASE" -- node apps/api/dist/.scripts/scripts/admin.js "${@:2}" --password-stdin; }

CODE=$(post /api/v1/auth/register "{\"email\":\"someone@example.com\",\"password\":\"$FIRST\",\"name\":\"Someone\"}")
[ "$CODE" = 404 ] || { echo "register answered $CODE, not 404, with registration closed"; exit 1; }; ok
[ "$(admin "$FIRST" user create --email "$EMAIL" --name Smoke)" = "Created the account $EMAIL." ] \
  || { echo "user create did not create the account"; exit 1; }; ok
[ "$(login "$FIRST")" = 200 ] || { echo "the new account cannot sign in"; exit 1; }; ok
# The sign-in above is the one session the new password ends.
[ "$(admin "$SECOND" user set-password --email "$EMAIL")" = "Set the password for $EMAIL and ended 1 session." ] \
  || { echo "user set-password did not replace the password"; exit 1; }; ok
[ "$(login "$FIRST")" = 401 ] || { echo "the old password still signs in"; exit 1; }
[ "$(login "$SECOND")" = 200 ] || { echo "the new password does not sign in"; exit 1; }; ok

[ "$CHECKS" -eq "$EXPECTED_CHECKS" ] || {
  echo "install smoke asserted $CHECKS of $EXPECTED_CHECKS checks: it did not finish"
  exit 1
}
echo "chart install smoke: ok ($TAG, $CHECKS checks)"
