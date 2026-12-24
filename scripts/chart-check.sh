#!/usr/bin/env bash
# Lints the chart and renders it in the shapes that matter, asserting the
# operational contract of the install guides, https://quillet.kozakov.dev/docs/install/.
set -euo pipefail
cd "$(dirname "$0")/.."
CH=charts/quillet
helm dependency build "$CH" >/dev/null
helm lint --strict "$CH" --set image.repository=r/quillet --set config.baseUrl=https://cms.example.com --set existingSecret=s
# `helm template` never renders NOTES.txt, so the closed-registration notes are
# pinned twice here: they name the account command, and they lint. The install
# smoke is what actually renders them.
grep -q 'admin.js user create' "$CH/templates/NOTES.txt" || { echo "MISSING: the account command in NOTES.txt"; exit 1; }
helm lint --strict "$CH" --set image.repository=r/quillet --set config.baseUrl=https://cms.example.com --set existingSecret=s --set config.authRegistration=closed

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
has 'migrate.js' "$OUT"; has 'proxy-body-size: 25664k' "$OUT"; has 'cert-manager.io/cluster-issuer: letsencrypt' "$OUT"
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
# The two addresses the chart writes itself carry their passwords
# percent-encoded. Written as it is, an `@`, a `/` or a `?` in one ended the
# password or the host early, and the application now refuses the address for
# its second `@` with advice an operator who never wrote it cannot follow.
OUT=$(render --set mongodb.enabled=true --set mongodb.auth.rootPassword=r --set-string 'mongodb.auth.password=p@ss/w?r d+' --set redis.enabled=true --set-string 'redis.auth.password=q@r/s?t' --set secret.sessionSecret=0123456789abcdef0123456789abcdef --set secret.webhookSecretKey=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=)
has 'mongodb://quillet:p%40ss%2Fw%3Fr%20d%2B@quillet-mongodb-headless:27017/' "$OUT"
has 'redis://:q%40r%2Fs%3Ft@quillet-redis-master:6379' "$OUT"

# Assets: disk by default, with a claim, mounted, and refused on RWO with two replicas.
OUT=$(render --set existingSecret=s)
has 'kind: PersistentVolumeClaim' "$OUT"; has 'mountPath: /data/assets' "$OUT"; has 'ASSET_BACKEND: "disk"' "$OUT"
has 'proxy-body-size: 25664k' "$(render --set existingSecret=s --set ingress.enabled=true --set ingress.host=h)"
has 'memory: 768Mi' "$OUT"

# The body-size annotation is the largest request the application takes for an
# upload, spelled the way nginx reads a size. That is the file limit plus the
# 64 KiB the application allows a multipart request on top of its file
# (`upload-reader.ts`): at the bare file limit, the edge refused a file the
# application would have taken. And it is worked out for every spelling the
# application accepts (`parseByteSize`), where `1gb` and `25MB` used to reach
# nginx as they were written and be refused. In `k` when it comes out whole,
# otherwise in bytes, quoted, because an annotation is a string.
ING=(--set existingSecret=s --set ingress.enabled=true --set ingress.host=h)
bodysize() { render "${ING[@]}" "${@:2}" --set-string "config.assetMaxBytes=$1" | sed -n 's/^ *nginx\.ingress\.kubernetes\.io\/proxy-body-size: //p'; }
expectsize() {
  local got; got=$(bodysize "$1")
  [ "$got" = "$2" ] || { echo "proxy-body-size for assetMaxBytes=$1: expected $2, got ${got:-nothing}"; exit 1; }
}
expectsize 25mb 25664k; expectsize 25MB 25664k; expectsize '25 mb' 25664k; expectsize ' 25mb ' 25664k
expectsize "25$(printf '\t')mb" 25664k; expectsize 512kb 576k
expectsize 1gb 1048640k; expectsize 1GB 1048640k
expectsize 1048576 1088k; expectsize 1024b 65k
expectsize 1.5mb 1600k; expectsize 2tb 2147483712k
expectsize 1000 '"66536"'; expectsize 0.5kb '"66048"'
# What the application refuses is passed on as it was written: the pods never
# start on it, and that is where it is named.
expectsize '25 m b' '25 m b'; expectsize 25mib 25mib
# A size written as a number in a values file reaches Helm as a float, which it
# prints as `2.62144e+07`: to nginx, and to the application, which refused it.
# The JSON body limit was the one that did not fail: the body parser read
# `1.048576e+07` as one byte, the pods started, and every JSON body got a 413.
NUMBER=$(mktemp); printf 'config:\n  assetMaxBytes: 26214400\n  jsonBodyLimit: 10485760\n  assetProjectQuotaBytes: 5368709120\n' > "$NUMBER"
OUT=$(render "${ING[@]}" -f "$NUMBER"); rm -f "$NUMBER"
has 'proxy-body-size: 25664k' "$OUT"; has 'ASSET_MAX_BYTES: "26214400"' "$OUT"
has 'JSON_BODY_LIMIT: "10485760"' "$OUT"; has 'ASSET_PROJECT_QUOTA_BYTES: "5368709120"' "$OUT"; lacks 'e\+0' "$OUT"
# An operator's own annotation takes the derived one's place: one key, theirs.
OUT=$(render "${ING[@]}" --set-string 'ingress.annotations.nginx\.ingress\.kubernetes\.io/proxy-body-size=300m' --set ingress.tls.issuer=letsencrypt)
[ "$(grep -c 'proxy-body-size' <<<"$OUT")" = 1 ] || { echo "proxy-body-size is rendered $(grep -c 'proxy-body-size' <<<"$OUT") times when an operator sets it"; exit 1; }
has 'proxy-body-size: 300m' "$OUT"; has 'cert-manager.io/cluster-issuer: letsencrypt' "$OUT"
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

# The migrate hook brings its own ServiceAccount: a pre-install hook runs before
# the release's ServiceAccount exists, and the Job's pod could not be created.
HOOK=$(render --set existingSecret=s --show-only templates/job-migrate.yaml)
has 'kind: ServiceAccount' "$HOOK"; has 'serviceAccountName: quillet-migrate' "$HOOK"
[ "$(grep -c 'helm.sh/hook: pre-install,pre-upgrade' <<<"$HOOK")" = 3 ] || { echo "expected 3 hook resources: ConfigMap, ServiceAccount, Job"; exit 1; }
SA=$(render --set existingSecret=s --show-only templates/serviceaccount.yaml)
has '^  name: quillet$' "$SA"; lacks 'helm.sh/hook' "$SA"                 # the release's own account is untouched
# …and boots against a writable disk root of its own, because the asset claim
# does not exist before a first install and the root filesystem is read-only.
grep -A1 'name: ASSET_DISK_ROOT' <<<"$HOOK" | grep -q 'value: /tmp/assets' || { echo "MISSING: the hook's scratch ASSET_DISK_ROOT"; exit 1; }
lacks 'ASSET_DISK_ROOT' "$(render --set existingSecret=s --set assets.backend=s3 --set assets.s3.endpoint=https://e --set assets.s3.bucket=b --show-only templates/job-migrate.yaml)"
HOOK=$(render --set existingSecret=s --set serviceAccount.create=false --set serviceAccount.name=ext --show-only templates/job-migrate.yaml)
lacks 'kind: ServiceAccount' "$HOOK"; has 'serviceAccountName: ext' "$HOOK"

# Two resizes at a time fit the 768Mi limit; a slow first boot is given a
# startup probe rather than restarted by the liveness one; an existing Secret's
# ASSET_SIGNING_SECRET is read when it is there, and not required to be.
INLINE=(--set secret.mongoUri=mongodb://m/db --set secret.redisUrl=redis://r --set secret.sessionSecret=0123456789abcdef0123456789abcdef --set secret.webhookSecretKey=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=)
OUT=$(render --set existingSecret=s)
has 'ASSET_TRANSFORM_CONCURRENCY: "2"' "$OUT"
has 'startupProbe:' "$OUT"; has 'failureThreshold: 60' "$OUT"
# Read from an existing Secret when the key is there, and not required to be.
grep -A1 'key: ASSET_SIGNING_SECRET' <<<"$OUT" | grep -q 'optional: true' || { echo "MISSING: an optional ASSET_SIGNING_SECRET reference"; exit 1; }
OUT=$(render "${INLINE[@]}")
lacks 'key: ASSET_SIGNING_SECRET' "$OUT"                                 # inline secrets: only when the value is set
has 'ASSET_TRANSFORM_CONCURRENCY: "4"' "$(render --set existingSecret=s --set config.assetTransformConcurrency=4)"
# `helm upgrade --reuse-values` from a release made before these two values
# existed hands the templates values without them; both fall back to the
# defaults rather than failing the render.
OUT=$(render --set existingSecret=s --set probes.startup=null --set config.assetTransformConcurrency=null)
has 'ASSET_TRANSFORM_CONCURRENCY: "2"' "$OUT"
grep -A5 'startupProbe:' <<<"$OUT" | grep -q 'path: /healthz' || { echo "MISSING: the default startup probe path"; exit 1; }
grep -A5 'startupProbe:' <<<"$OUT" | grep -q 'periodSeconds: 2' || { echo "MISSING: the default startup probe period"; exit 1; }
grep -A5 'startupProbe:' <<<"$OUT" | grep -q 'failureThreshold: 60' || { echo "MISSING: the default startup probe threshold"; exit 1; }
echo "chart check: ok"
