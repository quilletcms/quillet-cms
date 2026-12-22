{{/*
The chart name, overridable. Used as `app.kubernetes.io/name`.
*/}}
{{- define "quillet.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
The name every resource in this release is prefixed with.
*/}}
{{- define "quillet.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{- define "quillet.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{- end }}

{{- define "quillet.commonLabels" -}}
helm.sh/chart: {{ include "quillet.chart" . }}
app.kubernetes.io/name: {{ include "quillet.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Labels of the app and everything that serves it.
*/}}
{{- define "quillet.labels" -}}
{{ include "quillet.commonLabels" . }}
app.kubernetes.io/component: server
{{- end }}

{{/*
Labels of the migrate hook. The component is what keeps its short-lived pod out
of the Service's endpoints: it is Ready the moment it starts, and without a
distinguishing label the Service would route requests at a pod that serves none.
*/}}
{{- define "quillet.migrateLabels" -}}
{{ include "quillet.commonLabels" . }}
app.kubernetes.io/component: migrate
{{- end }}

{{/*
Selector labels. Immutable across upgrades — nothing derived from values that
an operator might change may appear here.
*/}}
{{- define "quillet.selectorLabels" -}}
app.kubernetes.io/name: {{ include "quillet.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/component: server
{{- end }}

{{- define "quillet.serviceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- default (include "quillet.fullname" .) .Values.serviceAccount.name }}
{{- else }}
{{- default "default" .Values.serviceAccount.name }}
{{- end }}
{{- end }}

{{/*
The ServiceAccount the migrate hook runs under. When the chart creates accounts
the hook gets its own, created as a hook resource, because a pre-install hook
runs before the release's ServiceAccount exists. An account the operator brings
already exists, so the hook shares it.
*/}}
{{- define "quillet.migrateServiceAccountName" -}}
{{- if .Values.serviceAccount.create }}
{{- printf "%s-migrate" (include "quillet.fullname" .) }}
{{- else }}
{{- include "quillet.serviceAccountName" . }}
{{- end }}
{{- end }}

{{/*
The image reference. `image.tag` falls back to the chart's appVersion.
*/}}
{{- define "quillet.image" -}}
{{- $tag := default .Chart.AppVersion .Values.image.tag -}}
{{- printf "%s:%s" (required "quillet: set image.repository" .Values.image.repository) $tag -}}
{{- end }}

{{/*
The Secret holding MONGO_URI, REDIS_URL, SESSION_SECRET and WEBHOOK_SECRET_KEY.

Takes (dict "root" $ "suffix" ""). `suffix` is "-migrate" for the hook copy;
an `existingSecret` is read directly by both, so it ignores the suffix.
*/}}
{{- define "quillet.secretName" -}}
{{- if .root.Values.existingSecret -}}
{{- .root.Values.existingSecret -}}
{{- else -}}
{{- printf "%s%s" (include "quillet.fullname" .root) .suffix -}}
{{- end -}}
{{- end }}

{{/*
The ConfigMap holding the non-secret configuration. Same dict as above.
*/}}
{{- define "quillet.configMapName" -}}
{{- printf "%s%s" (include "quillet.fullname" .root) .suffix -}}
{{- end }}

{{/*
A user name or a password as an address carries it: percent-encoded, with a
space as `%20`, which is what the drivers decode. Written as it is, an `@`, a
`/` or a `?` in a password ends the password or the host early.
*/}}
{{- define "quillet.inAddress" -}}
{{- . | urlquery | replace "+" "%20" -}}
{{- end -}}

{{/*
The Mongo URI derived from the evaluation subchart, or "" when it is disabled —
"" meaning "the operator supplied one".
*/}}
{{- define "quillet.mongoUri" -}}
{{- if .Values.mongodb.enabled -}}
{{- if ne .Values.mongodb.architecture "replicaset" -}}
{{- fail "quillet: mongodb.architecture must be replicaset — the app uses multi-document transactions" -}}
{{- end -}}
{{- $user := required "quillet: set mongodb.auth.username" .Values.mongodb.auth.username -}}
{{- $pw := required "quillet: set mongodb.auth.password" .Values.mongodb.auth.password -}}
{{- $db := required "quillet: set mongodb.auth.database" .Values.mongodb.auth.database -}}
{{- $rs := default "rs0" .Values.mongodb.replicaSetName -}}
{{- printf "mongodb://%s:%s@%s-mongodb-headless:27017/%s?replicaSet=%s&authSource=%s" (include "quillet.inAddress" $user) (include "quillet.inAddress" $pw) .Release.Name $db $rs $db -}}
{{- end -}}
{{- end }}

{{/*
The Redis URL derived from the evaluation subchart, or "" when it is disabled.
*/}}
{{- define "quillet.redisUrl" -}}
{{- if .Values.redis.enabled -}}
{{- if .Values.redis.auth.enabled -}}
{{- printf "redis://:%s@%s-redis-master:6379" (include "quillet.inAddress" (required "quillet: set redis.auth.password" .Values.redis.auth.password)) .Release.Name -}}
{{- else -}}
{{- printf "redis://%s-redis-master:6379" .Release.Name -}}
{{- end -}}
{{- end -}}
{{- end }}

{{/*
The non-secret configuration, one key per environment variable the app reads.
Shared by the app's ConfigMap and the migrate hook's copy of it. Strings only:
a ConfigMap has no other type.
*/}}
{{- define "quillet.configData" -}}
NODE_ENV: "production"
BASE_URL: {{ required "quillet: set config.baseUrl" .Values.config.baseUrl | quote }}
LOG_LEVEL: {{ .Values.config.logLevel | quote }}
TRUST_PROXY: {{ .Values.config.trustProxy | quote }}
AUTH_RATE_LIMIT: {{ .Values.config.authRateLimit | quote }}
AUTH_RATE_LIMIT_WINDOW_MS: {{ .Values.config.authRateLimitWindowMs | quote }}
AUTH_REGISTRATION: {{ .Values.config.authRegistration | quote }}
AUTH_GITHUB: {{ ternary "on" "off" .Values.auth.github.enabled | quote }}
{{- if .Values.auth.github.enabled }}
AUTH_GITHUB_CLIENT_ID: {{ required "quillet: set auth.github.clientId" .Values.auth.github.clientId | quote }}
AUTH_GITHUB_ALLOWED_ORGS: {{ required "quillet: set auth.github.allowedOrgs" .Values.auth.github.allowedOrgs | quote }}
{{- end }}
AUTH_GOOGLE: {{ ternary "on" "off" .Values.auth.google.enabled | quote }}
{{- if .Values.auth.google.enabled }}
AUTH_GOOGLE_CLIENT_ID: {{ required "quillet: set auth.google.clientId" .Values.auth.google.clientId | quote }}
AUTH_GOOGLE_ALLOWED_DOMAINS: {{ required "quillet: set auth.google.allowedDomains" .Values.auth.google.allowedDomains | quote }}
{{- end }}
DELIVERY_RATE_LIMIT: {{ .Values.config.deliveryRateLimit | quote }}
DELIVERY_RATE_LIMIT_WINDOW_MS: {{ .Values.config.deliveryRateLimitWindowMs | quote }}
JSON_BODY_LIMIT: {{ include "quillet.wholeNumber" .Values.config.jsonBodyLimit | quote }}
SHUTDOWN_GRACE_MS: {{ .Values.config.shutdownGraceMs | quote }}
ASSET_BACKEND: {{ .Values.assets.backend | quote }}
{{- if eq .Values.assets.backend "disk" }}
ASSET_DISK_ROOT: {{ .Values.assets.disk.mountPath | quote }}
{{- else }}
ASSET_S3_ENDPOINT: {{ required "quillet: set assets.s3.endpoint" .Values.assets.s3.endpoint | quote }}
ASSET_S3_REGION: {{ .Values.assets.s3.region | quote }}
ASSET_S3_BUCKET: {{ required "quillet: set assets.s3.bucket" .Values.assets.s3.bucket | quote }}
ASSET_S3_FORCE_PATH_STYLE: {{ .Values.assets.s3.forcePathStyle | quote }}
ASSET_S3_PREFIX: {{ .Values.assets.s3.prefix | quote }}
{{- end }}
ASSET_PUBLIC_URL: {{ .Values.config.assetPublicUrl | quote }}
ASSET_MAX_BYTES: {{ include "quillet.wholeNumber" .Values.config.assetMaxBytes | quote }}
ASSET_PROJECT_QUOTA_BYTES: {{ include "quillet.wholeNumber" .Values.config.assetProjectQuotaBytes | quote }}
ASSET_IMAGE_WIDTHS: {{ .Values.config.assetImageWidths | quote }}
ASSET_UPLOAD_RATE_LIMIT: {{ .Values.config.assetUploadRateLimit | quote }}
ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS: {{ .Values.config.assetUploadRateLimitWindowMs | quote }}
{{- /* Absent from the values of a release older than it, which `--reuse-values` keeps. */}}
{{- $transforms := .Values.config.assetTransformConcurrency }}
ASSET_TRANSFORM_CONCURRENCY: {{ ternary 2 $transforms (kindIs "invalid" $transforms) | quote }}
WEBHOOK_ALLOW_HTTP: {{ ternary "1" "0" .Values.config.webhookAllowHttp | quote }}
WEBHOOK_ALLOW_PRIVATE_NETWORKS: {{ ternary "1" "0" .Values.config.webhookAllowPrivateNetworks | quote }}
WEBHOOK_TIMEOUT_MS: {{ .Values.config.webhookTimeoutMs | quote }}
WEBHOOK_RATE_LIMIT: {{ .Values.config.webhookRateLimit | quote }}
WEBHOOK_WORKER: {{ ternary "1" "0" .Values.config.webhookWorker | quote }}
PROMOTION_RATE_LIMIT: {{ .Values.config.promotionRateLimit | quote }}
PROMOTION_RATE_LIMIT_WINDOW_MS: {{ .Values.config.promotionRateLimitWindowMs | quote }}
SERVE_API: {{ ternary "on" "off" .Values.serve.api | quote }}
SERVE_DASHBOARD: {{ ternary "on" "off" .Values.serve.dashboard | quote }}
SERVE_MCP: {{ ternary "on" "off" .Values.serve.mcp | quote }}
{{- if .Values.mcp.issuerUrl }}
MCP_ISSUER_URL: {{ .Values.mcp.issuerUrl | quote }}
{{- end }}
MCP_RESOURCE_URLS: {{ join "," .Values.mcp.resourceUrls | quote }}
MCP_RATE_LIMIT: {{ .Values.mcp.rateLimit | quote }}
MCP_RATE_LIMIT_WINDOW_MS: {{ .Values.mcp.rateLimitWindowMs | quote }}
{{- end }}

{{/*
The four secret values, derived from the subcharts when those are enabled and
otherwise required outright. Shared by the Secret and the hook's copy of it.
The bucket credentials join them only under `s3`; under `disk` there is no
bucket to reach and requiring them would fail every disk install. A provider's
client secret joins them only while it is enabled, for the same reason.
*/}}
{{- define "quillet.secretData" -}}
MONGO_URI: {{ include "quillet.mongoUri" . | default .Values.secret.mongoUri | required "quillet: set existingSecret, secret.mongoUri, or mongodb.enabled" | quote }}
REDIS_URL: {{ include "quillet.redisUrl" . | default .Values.secret.redisUrl | required "quillet: set existingSecret, secret.redisUrl, or redis.enabled" | quote }}
SESSION_SECRET: {{ .Values.secret.sessionSecret | required "quillet: set existingSecret or secret.sessionSecret" | quote }}
WEBHOOK_SECRET_KEY: {{ .Values.secret.webhookSecretKey | required "quillet: set existingSecret or secret.webhookSecretKey (openssl rand -base64 32)" | quote }}
{{- if .Values.secret.assetSigningSecret }}
ASSET_SIGNING_SECRET: {{ .Values.secret.assetSigningSecret | quote }}
{{- end }}
{{- if eq .Values.assets.backend "s3" }}
ASSET_S3_ACCESS_KEY_ID: {{ .Values.secret.s3AccessKeyId | required "quillet: set existingSecret or secret.s3AccessKeyId" | quote }}
ASSET_S3_SECRET_ACCESS_KEY: {{ .Values.secret.s3SecretAccessKey | required "quillet: set existingSecret or secret.s3SecretAccessKey" | quote }}
{{- end }}
{{- if .Values.auth.github.enabled }}
AUTH_GITHUB_CLIENT_SECRET: {{ .Values.secret.githubClientSecret | required "quillet: set existingSecret or secret.githubClientSecret" | quote }}
{{- end }}
{{- if .Values.auth.google.enabled }}
AUTH_GOOGLE_CLIENT_SECRET: {{ .Values.secret.googleClientSecret | required "quillet: set existingSecret or secret.googleClientSecret" | quote }}
{{- end }}
{{- end }}

{{/*
The non-secret environment, as an `envFrom` list. Same dict as `secretName`.
*/}}
{{- define "quillet.envFrom" -}}
- configMapRef:
    name: {{ include "quillet.configMapName" . }}
{{- end }}

{{/*
The shared environment of the app container and the migrate job: the two
variables the chart pins, the four secret keys, and whatever the operator
added. Same dict as `secretName`.

ASSET_SIGNING_SECRET is optional. A Secret the chart renders carries it only
when `secret.assetSigningSecret` is set, so the reference follows that value.
An `existingSecret` may or may not carry it and the chart cannot look, so the
reference is always there and marked optional: the key is read when present,
and the app derives one from SESSION_SECRET when it is not.
*/}}
{{- define "quillet.env" -}}
{{- $secret := include "quillet.secretName" . -}}
{{- $keys := list "MONGO_URI" "REDIS_URL" "SESSION_SECRET" "WEBHOOK_SECRET_KEY" -}}
{{- if or .root.Values.existingSecret .root.Values.secret.assetSigningSecret -}}
{{- $keys = concat $keys (list "ASSET_SIGNING_SECRET") -}}
{{- end -}}
{{- if eq .root.Values.assets.backend "s3" -}}
{{- $keys = concat $keys (list "ASSET_S3_ACCESS_KEY_ID" "ASSET_S3_SECRET_ACCESS_KEY") -}}
{{- end -}}
{{- if .root.Values.auth.github.enabled -}}
{{- $keys = concat $keys (list "AUTH_GITHUB_CLIENT_SECRET") -}}
{{- end -}}
{{- if .root.Values.auth.google.enabled -}}
{{- $keys = concat $keys (list "AUTH_GOOGLE_CLIENT_SECRET") -}}
{{- end -}}
- name: PORT
  value: "3000"
- name: DASHBOARD_DIST
  value: /app/apps/dashboard/dist
{{- range $key := $keys }}
- name: {{ $key }}
  valueFrom:
    secretKeyRef:
      name: {{ $secret }}
      key: {{ $key }}
      {{- if and $.root.Values.existingSecret (eq $key "ASSET_SIGNING_SECRET") }}
      optional: true
      {{- end }}
{{- end }}
{{- with .root.Values.extraEnv }}
{{ toYaml . }}
{{- end }}
{{- end }}

{{/*
A size as it was written, for the application to read.

A size written as a number in a values file reaches Helm as a float, and a
float of a million or more is printed `2.62144e+07`. The application refuses
that for an upload limit and a quota, and reads it as one byte for the JSON
body limit, where the pods start and every JSON body is answered 413. A float
is made a whole number first; a string is left alone.
*/}}
{{- define "quillet.wholeNumber" -}}
{{- if kindIs "float64" . -}}{{- int64 . -}}{{- else -}}{{- . -}}{{- end -}}
{{- end -}}

{{/*
The largest request the application takes for an upload, as nginx reads a size.

That is `config.assetMaxBytes` plus 64 KiB: the application allows a multipart
request that much on top of its file (`ENVELOPE_ALLOWANCE` in
`apps/api/src/assets/upload-reader.ts`), so an edge set to the bare file limit
refuses a file the application would have taken.

The application takes a number with an optional `b`, `kb`, `mb`, `gb` or `tb`,
in either case, with a decimal point and with whitespace around it and before
the unit (`parseByteSize`). nginx takes a whole number with `k`, `m` or `g` and
nothing else. So the size is worked out in bytes, rounded up, and written in
`k` when it comes out whole and in bytes when it does not. A value the
application would refuse is passed on as it is: the pods never start on it,
and that is where it is named.
*/}}
{{- define "quillet.nginxBodySize" -}}
{{- $given := include "quillet.wholeNumber" .Values.config.assetMaxBytes -}}
{{- $text := regexReplaceAll "^\\s*([0-9]+(?:\\.[0-9]+)?)\\s*([kmgt]?b)?\\s*$" (lower $given) "${1}${2}" -}}
{{- if regexMatch "^[0-9]+(\\.[0-9]+)?([kmgt]?b)?$" $text -}}
{{- $unit := regexFind "[kmgt]?b$" $text | default "b" -}}
{{- $number := regexFind "^[0-9]+(\\.[0-9]+)?" $text | float64 -}}
{{- $scale := get (dict "b" 1 "kb" 1024 "mb" 1048576 "gb" 1073741824 "tb" 1099511627776) $unit -}}
{{- $bytes := add (mulf $number $scale | ceil | int64) 65536 -}}
{{- if eq (mod $bytes 1024) 0 -}}{{- div $bytes 1024 -}}k{{- else -}}{{- $bytes -}}{{- end -}}
{{- else -}}
{{- $given -}}
{{- end -}}
{{- end -}}

{{/*
The grace-period arithmetic, enforced. A drain takes `lifecycle.preStopSeconds`
plus `config.shutdownGraceMs` at worst; if the kubelet's grace period does not
exceed that, the SIGKILL lands mid-drain and requests are dropped on every
rollout, with no symptom at install time. Included from deployment.yaml.
*/}}
{{- define "quillet.assertGrace" -}}
{{- if le (int .Values.terminationGracePeriodSeconds) (add (div (int .Values.config.shutdownGraceMs) 1000) (int .Values.lifecycle.preStopSeconds)) -}}
{{- fail "quillet: terminationGracePeriodSeconds must exceed config.shutdownGraceMs + lifecycle.preStopSeconds" -}}
{{- end -}}
{{- end }}

{{/*
Disk storage is one filesystem shared by every replica. A ReadWriteOnce claim
cannot be mounted by two pods on two nodes, so the chart refuses the
combination rather than rendering a rollout that half the pods fail.
*/}}
{{- define "quillet.assertAssets" -}}
{{- if and (eq .Values.assets.backend "disk") (ne .Values.assets.disk.accessMode "ReadWriteMany") (or (gt (int .Values.replicaCount) 1) .Values.autoscaling.enabled) -}}
{{- fail "quillet: assets.backend=disk needs assets.disk.accessMode=ReadWriteMany when replicaCount > 1 or autoscaling is enabled" -}}
{{- end -}}
{{- end }}
