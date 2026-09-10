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
The image reference. `image.tag` falls back to the chart's appVersion.
*/}}
{{- define "quillet.image" -}}
{{- $tag := default .Chart.AppVersion .Values.image.tag -}}
{{- printf "%s:%s" (required "quillet: set image.repository" .Values.image.repository) $tag -}}
{{- end }}

{{/*
The Secret holding MONGO_URI, REDIS_URL and SESSION_SECRET.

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
{{- printf "mongodb://%s:%s@%s-mongodb-headless:27017/%s?replicaSet=%s&authSource=%s" $user $pw .Release.Name $db $rs $db -}}
{{- end -}}
{{- end }}

{{/*
The Redis URL derived from the evaluation subchart, or "" when it is disabled.
*/}}
{{- define "quillet.redisUrl" -}}
{{- if .Values.redis.enabled -}}
{{- if .Values.redis.auth.enabled -}}
{{- printf "redis://:%s@%s-redis-master:6379" (required "quillet: set redis.auth.password" .Values.redis.auth.password) .Release.Name -}}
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
DELIVERY_RATE_LIMIT: {{ .Values.config.deliveryRateLimit | quote }}
DELIVERY_RATE_LIMIT_WINDOW_MS: {{ .Values.config.deliveryRateLimitWindowMs | quote }}
JSON_BODY_LIMIT: {{ .Values.config.jsonBodyLimit | quote }}
SHUTDOWN_GRACE_MS: {{ .Values.config.shutdownGraceMs | quote }}
{{- end }}

{{/*
The three secret values, derived from the subcharts when those are enabled and
otherwise required outright. Shared by the Secret and the hook's copy of it.
*/}}
{{- define "quillet.secretData" -}}
MONGO_URI: {{ include "quillet.mongoUri" . | default .Values.secret.mongoUri | required "quillet: set existingSecret, secret.mongoUri, or mongodb.enabled" | quote }}
REDIS_URL: {{ include "quillet.redisUrl" . | default .Values.secret.redisUrl | required "quillet: set existingSecret, secret.redisUrl, or redis.enabled" | quote }}
SESSION_SECRET: {{ .Values.secret.sessionSecret | required "quillet: set existingSecret or secret.sessionSecret" | quote }}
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
variables the chart pins, the three secret keys, and whatever the operator
added. Same dict as `secretName`.
*/}}
{{- define "quillet.env" -}}
{{- $secret := include "quillet.secretName" . -}}
- name: PORT
  value: "3000"
- name: DASHBOARD_DIST
  value: /app/apps/dashboard/dist
{{- range $key := list "MONGO_URI" "REDIS_URL" "SESSION_SECRET" }}
- name: {{ $key }}
  valueFrom:
    secretKeyRef:
      name: {{ $secret }}
      key: {{ $key }}
{{- end }}
{{- with .root.Values.extraEnv }}
{{ toYaml . }}
{{- end }}
{{- end }}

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
