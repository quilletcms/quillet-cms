#!/usr/bin/env bash
# Lints the chart and renders it in the shapes that matter, asserting the
# operational contract the app documents in README "Deployment notes".
set -euo pipefail
cd "$(dirname "$0")/.."
CH=charts/quillet
helm dependency build "$CH" >/dev/null
helm lint --strict "$CH" --set image.repository=r/quillet --set config.baseUrl=https://cms.example.com --set existingSecret=s

render() { helm template quillet "$CH" --set image.repository=r/quillet --set config.baseUrl=https://cms.example.com "$@"; }
has() { grep -qE -- "$1" <<<"$2" || { echo "MISSING: $1"; exit 1; }; }
lacks() { grep -qE -- "$1" <<<"$2" && { echo "UNEXPECTED: $1"; exit 1; } || true; }
mustfail() { local out; out=$(render "$@" 2>&1) && { echo "RENDERED, expected a failure: $*"; exit 1; }; echo "$out"; }

# Minimal values (spec 12.2) with an existing secret.
OUT=$(render --set existingSecret=quillet-secrets --set ingress.enabled=true --set ingress.host=cms.example.com --set ingress.tls.issuer=letsencrypt)
has 'kind: Deployment' "$OUT"; has 'path: /healthz' "$OUT"; has 'path: /readyz' "$OUT"
has 'terminationGracePeriodSeconds: 30' "$OUT"; has 'command: \["sleep", "5"\]|- sleep' "$OUT"
has 'TRUST_PROXY: "1"' "$OUT"; has 'runAsNonRoot: true' "$OUT"; has 'readOnlyRootFilesystem: true' "$OUT"
has 'automountServiceAccountToken: false' "$OUT"
has 'name: quillet-secrets' "$OUT"; lacks 'kind: Secret' "$OUT"           # nothing rendered when existingSecret is used
has 'helm.sh/hook: pre-install,pre-upgrade' "$OUT"; has 'activeDeadlineSeconds: 120' "$OUT"
has 'migrate.js' "$OUT"; has 'proxy-body-size: 10m' "$OUT"; has 'cert-manager.io/cluster-issuer: letsencrypt' "$OUT"
has 'kind: Ingress' "$OUT"; lacks 'kind: HorizontalPodAutoscaler' "$OUT"
lacks 'SESSION_SECRET: ' "$OUT"                                            # never in a ConfigMap

# Inline secrets, HPA on, migrate off.
OUT=$(render --set secret.mongoUri=mongodb://m/db --set secret.redisUrl=redis://r --set secret.sessionSecret=0123456789abcdef0123456789abcdef --set autoscaling.enabled=true --set migrate.enabled=false)
has 'kind: Secret' "$OUT"; has 'kind: HorizontalPodAutoscaler' "$OUT"; lacks 'kind: Job' "$OUT"; lacks '^  replicas:' "$OUT"

# Missing secrets fail loudly.
if render >/dev/null 2>&1; then echo "rendered without any secret"; exit 1; fi

# The grace-period arithmetic is enforced, not merely documented: a drain of
# preStop + SHUTDOWN_GRACE_MS must fit inside the termination grace period.
OUT=$(mustfail --set existingSecret=s --set config.shutdownGraceMs=60000)
has 'terminationGracePeriodSeconds must exceed config.shutdownGraceMs' "$OUT"
OUT=$(render --set existingSecret=s)                                       # 5 + 10 < 30, so the defaults pass
has 'terminationGracePeriodSeconds: 30' "$OUT"

# Evaluation install derives the URIs from the subcharts.
OUT=$(render --set mongodb.enabled=true --set mongodb.auth.rootPassword=r --set mongodb.auth.password=p --set redis.enabled=true --set redis.auth.password=q --set secret.sessionSecret=0123456789abcdef0123456789abcdef)
has 'quillet-mongodb-headless' "$OUT"; has 'quillet-redis-master' "$OUT"; has 'replicaSet=rs0' "$OUT"
lacks 'mongodb-arbiter' "$OUT"                                             # one data node needs no arbiter
echo "chart check: ok"
