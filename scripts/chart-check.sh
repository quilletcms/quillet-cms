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
has 'migrate.js' "$OUT"; has 'proxy-body-size: 25m' "$OUT"; has 'cert-manager.io/cluster-issuer: letsencrypt' "$OUT"
has 'kind: Ingress' "$OUT"; lacks 'kind: HorizontalPodAutoscaler' "$OUT"
lacks 'SESSION_SECRET: ' "$OUT"                                            # never in a ConfigMap
has 'WEBHOOK_WORKER: "1"' "$OUT"; has 'WEBHOOK_ALLOW_HTTP: "0"' "$OUT"; has 'WEBHOOK_ALLOW_PRIVATE_NETWORKS: "0"' "$OUT"
has 'WEBHOOK_TIMEOUT_MS: "10000"' "$OUT"; has 'WEBHOOK_RATE_LIMIT: "60"' "$OUT"
has 'key: WEBHOOK_SECRET_KEY' "$OUT"; lacks 'WEBHOOK_SECRET_KEY: ' "$OUT"  # mounted from the Secret, never in a ConfigMap

# Inline secrets, HPA on, migrate off. Autoscaling means more than one pod, so
# this one runs on the bucket: `quillet.assertAssets` refuses disk on a
# ReadWriteOnce claim above one replica.
OUT=$(render --set secret.mongoUri=mongodb://m/db --set secret.redisUrl=redis://r --set secret.sessionSecret=0123456789abcdef0123456789abcdef --set secret.webhookSecretKey=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= --set autoscaling.enabled=true --set migrate.enabled=false --set assets.backend=s3 --set assets.s3.endpoint=https://fra1.digitaloceanspaces.com --set assets.s3.bucket=b --set secret.s3AccessKeyId=k --set secret.s3SecretAccessKey=v)
has 'kind: Secret' "$OUT"; has 'kind: HorizontalPodAutoscaler' "$OUT"; lacks 'kind: Job' "$OUT"; lacks '^  replicas:' "$OUT"
has 'WEBHOOK_SECRET_KEY: ' "$OUT"

# Missing secrets fail loudly.
if render >/dev/null 2>&1; then echo "rendered without any secret"; exit 1; fi
# Three secrets are no longer enough: the webhook key is required too.
OUT=$(mustfail --set secret.mongoUri=mongodb://m/db --set secret.redisUrl=redis://r --set secret.sessionSecret=0123456789abcdef0123456789abcdef)
has 'secret.webhookSecretKey' "$OUT"

# The grace-period arithmetic is enforced, not merely documented: a drain of
# preStop + SHUTDOWN_GRACE_MS must fit inside the termination grace period.
OUT=$(mustfail --set existingSecret=s --set config.shutdownGraceMs=60000)
has 'terminationGracePeriodSeconds must exceed config.shutdownGraceMs' "$OUT"
OUT=$(render --set existingSecret=s)                                       # 5 + 10 < 30, so the defaults pass
has 'terminationGracePeriodSeconds: 30' "$OUT"

# Evaluation install derives the URIs from the subcharts.
OUT=$(render --set mongodb.enabled=true --set mongodb.auth.rootPassword=r --set mongodb.auth.password=p --set redis.enabled=true --set redis.auth.password=q --set secret.sessionSecret=0123456789abcdef0123456789abcdef --set secret.webhookSecretKey=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=)
has 'quillet-mongodb-headless' "$OUT"; has 'quillet-redis-master' "$OUT"; has 'replicaSet=rs0' "$OUT"
lacks 'mongodb-arbiter' "$OUT"                                             # one data node needs no arbiter

# Assets: disk by default, with a claim, mounted, and refused on RWO with two replicas.
OUT=$(render --set existingSecret=s)
has 'kind: PersistentVolumeClaim' "$OUT"; has 'mountPath: /data/assets' "$OUT"; has 'ASSET_BACKEND: "disk"' "$OUT"
has 'proxy-body-size: 25m' "$(render --set existingSecret=s --set ingress.enabled=true --set ingress.host=h)"
has 'memory: 768Mi' "$OUT"
OUT=$(mustfail --set existingSecret=s --set replicaCount=2)
has 'ReadWriteMany' "$OUT"
# Autoscaling is the half with no install-time symptom: it renders, then the
# scaled-up pods hang on FailedAttachVolume. Assert it as well as replicaCount.
OUT=$(mustfail --set existingSecret=s --set autoscaling.enabled=true)
has 'ReadWriteMany' "$OUT"
OUT=$(render --set existingSecret=s --set replicaCount=2 --set assets.disk.accessMode=ReadWriteMany); has 'ReadWriteMany' "$OUT"
OUT=$(render --set existingSecret=s --set replicaCount=1); lacks 'ReadWriteMany' "$OUT"
# s3: no claim, the two secret keys mounted, the endpoint in the ConfigMap.
OUT=$(render --set existingSecret=s --set assets.backend=s3 --set assets.s3.endpoint=https://fra1.digitaloceanspaces.com --set assets.s3.bucket=b)
lacks 'kind: PersistentVolumeClaim' "$OUT"; has 'ASSET_S3_ENDPOINT' "$OUT"; has 'key: ASSET_S3_SECRET_ACCESS_KEY' "$OUT"; lacks 'ASSET_S3_SECRET_ACCESS_KEY: ' "$OUT"
mustfail --set existingSecret=s --set assets.backend=s3 >/dev/null   # endpoint and bucket are required

# Sign-in: both providers off by default, nothing of theirs in the ConfigMap
# but the two switches; on, the id and list in the ConfigMap and the secret in
# the Secret — or from the existing one — and never a client secret in a ConfigMap.
OUT=$(render --set existingSecret=s)
has 'AUTH_REGISTRATION: "open"' "$OUT"; has 'AUTH_GITHUB: "off"' "$OUT"; has 'AUTH_GOOGLE: "off"' "$OUT"
lacks 'AUTH_GITHUB_CLIENT_ID' "$OUT"; lacks 'AUTH_GITHUB_CLIENT_SECRET' "$OUT"; lacks 'AUTH_GOOGLE_CLIENT_ID' "$OUT"
OUT=$(render --set existingSecret=s --set config.authRegistration=closed --set auth.github.enabled=true --set auth.github.clientId=c --set auth.github.allowedOrgs=acme --set auth.google.enabled=true --set auth.google.clientId=g --set auth.google.allowedDomains=example.com)
has 'AUTH_REGISTRATION: "closed"' "$OUT"; has 'AUTH_GITHUB: "on"' "$OUT"; has 'AUTH_GITHUB_CLIENT_ID: "c"' "$OUT"; has 'AUTH_GITHUB_ALLOWED_ORGS: "acme"' "$OUT"
has 'AUTH_GOOGLE: "on"' "$OUT"; has 'AUTH_GOOGLE_CLIENT_ID: "g"' "$OUT"; has 'AUTH_GOOGLE_ALLOWED_DOMAINS: "example.com"' "$OUT"
has 'key: AUTH_GITHUB_CLIENT_SECRET' "$OUT"; has 'key: AUTH_GOOGLE_CLIENT_SECRET' "$OUT"
lacks 'AUTH_GITHUB_CLIENT_SECRET: ' "$OUT"; lacks 'AUTH_GOOGLE_CLIENT_SECRET: ' "$OUT"
OUT=$(render --set secret.mongoUri=mongodb://m/db --set secret.redisUrl=redis://r --set secret.sessionSecret=0123456789abcdef0123456789abcdef --set secret.webhookSecretKey=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= --set auth.github.enabled=true --set auth.github.clientId=c --set auth.github.allowedOrgs=acme --set secret.githubClientSecret=shh)
has 'AUTH_GITHUB_CLIENT_SECRET: "shh"' "$OUT"
mustfail --set existingSecret=s --set auth.github.enabled=true >/dev/null                       # clientId and allowedOrgs are required
mustfail --set secret.mongoUri=mongodb://m/db --set secret.redisUrl=redis://r --set secret.sessionSecret=0123456789abcdef0123456789abcdef --set secret.webhookSecretKey=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= --set auth.google.enabled=true --set auth.google.clientId=g --set auth.google.allowedDomains=d >/dev/null   # the inline secret is required
# Webhook booleans reach the ConfigMap as the "1"/"0" the app reads.
OUT=$(render --set existingSecret=s --set config.webhookWorker=false --set config.webhookAllowPrivateNetworks=true)
has 'WEBHOOK_WORKER: "0"' "$OUT"; has 'WEBHOOK_ALLOW_PRIVATE_NETWORKS: "1"' "$OUT"

# Roles: the API and the dashboard on and MCP off by default, the issuer left
# to BASE_URL, no other resource URLs, the default per-token budget.
OUT=$(render --set existingSecret=s)
has 'SERVE_API: "on"' "$OUT"; has 'SERVE_DASHBOARD: "on"' "$OUT"; has 'SERVE_MCP: "off"' "$OUT"
lacks 'MCP_ISSUER_URL' "$OUT"; has 'MCP_RESOURCE_URLS: ""' "$OUT"
has 'MCP_RATE_LIMIT: "300"' "$OUT"; has 'MCP_RATE_LIMIT_WINDOW_MS: "60000"' "$OUT"
# An MCP-only release of a split deployment: the issuer named, the resource
# list joined with commas the way the app splits it.
OUT=$(render --set existingSecret=s --set serve.api=false --set serve.dashboard=false --set serve.mcp=true --set mcp.issuerUrl=https://cms.example.com --set 'mcp.resourceUrls={https://mcp-a.example.com/mcp,https://mcp-b.example.com/mcp}' --set mcp.rateLimit=50)
has 'SERVE_API: "off"' "$OUT"; has 'SERVE_DASHBOARD: "off"' "$OUT"; has 'SERVE_MCP: "on"' "$OUT"
has 'MCP_ISSUER_URL: "https://cms.example.com"' "$OUT"
has 'MCP_RESOURCE_URLS: "https://mcp-a.example.com/mcp,https://mcp-b.example.com/mcp"' "$OUT"
has 'MCP_RATE_LIMIT: "50"' "$OUT"
echo "chart check: ok"
