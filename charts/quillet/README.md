# quillet

Quillet CMS on Kubernetes: one image serving the management API, the delivery
API and the dashboard, plus the index migration that has to run before new pods
take traffic.

Mongo and Redis are **external by default** — a managed database and a managed
cache, pointed at by URI. The `mongodb` and `redis` subcharts exist for a
self-contained evaluation install and are off unless you turn them on.

## Install

Build and push the image first (`docker build --platform linux/amd64 …` from
the repository root; see the repository's `CONTRIBUTING.md`).

Create the Secret. Its four keys are the ones the application refuses to start
without, and keeping them out of `values.yaml` keeps them out of your history:

```bash
kubectl create secret generic quillet-secrets \
  --from-literal=MONGO_URI='mongodb+srv://user:pw@cluster/quillet?replicaSet=rs0' \
  --from-literal=REDIS_URL='rediss://:pw@cache:25061' \
  --from-literal=SESSION_SECRET="$(openssl rand -hex 32)" \
  --from-literal=WEBHOOK_SECRET_KEY="$(openssl rand -base64 32)"
```

`MONGO_URI` must address a **replica set**: Quillet writes with multi-document
transactions, which a standalone `mongod` refuses. It may name one member or
every member, each with its port
(`mongodb://user:pw@h1:27017,h2:27017/quillet?replicaSet=rs0`). `SESSION_SECRET` must be at
least 32 characters, and rotating it invalidates every session.
`WEBHOOK_SECRET_KEY` encrypts webhook secrets at rest; losing it means every
webhook has to be rotated.

Then the values — this is the whole minimal file:

```yaml
# values.yaml
image:
  repository: registry.digitalocean.com/acme/quillet
  tag: '1.6.3'
ingress:
  enabled: true
  host: cms.example.com
  tls:
    issuer: letsencrypt-prod
config:
  baseUrl: https://cms.example.com
existingSecret: quillet-secrets
```

```bash
helm dependency build ./charts/quillet
helm install quillet ./charts/quillet -f values.yaml
```

`replicaCount` defaults to **1**, not 2, because the default asset backend is
`disk` on a `ReadWriteOnce` claim and one such claim cannot be mounted by two
pods on two nodes — the chart refuses that combination outright rather than
rendering a rollout half the pods fail. Raise it once assets are on a bucket
(`assets.backend: s3`) or on a `ReadWriteMany` claim.

Signing in with GitHub or Google is off until `auth.github.enabled` or
`auth.google.enabled` is set. Register each OAuth client against the same host,
with the callback URL `https://<ingress.host>/api/v1/auth/github/callback` or
`https://<ingress.host>/api/v1/auth/google/callback` — the chart derives neither,
so a host that disagrees with `config.baseUrl` shows up as a refused callback.

## Upgrade

```bash
helm upgrade quillet ./charts/quillet -f values.yaml --set image.tag=1.6.3 --wait
```

Upgrade with `-f values.yaml`, as above, or with `--reset-then-reuse-values`,
which starts from this chart's defaults and lays the previous release's values
over them. `--reuse-values` does not: it keeps the previous release's values
exactly as they were, shape included, so a key the chart has added since is
simply absent. The two this release adds, `probes.startup` and
`config.assetTransformConcurrency`, fall back to their defaults when absent, so
an upgrade from 1.5.1 with `--reuse-values` still renders, but it is not the way
to upgrade.

Every upgrade runs the index migration first, as a `pre-upgrade` hook
(`syncIndexes()` — it creates what is missing, drops what the schemas stopped
declaring, and does nothing when the two agree). The hook's `backoffLimit` is
`0` and its `activeDeadlineSeconds` `120`, so a failed or hung migration stops
the rollout instead of letting new pods reach a database whose indexes do not
match their expectations. A migration that cannot reach Mongo does not wait for
that deadline: it tries three times, writes a `mongo.unreachable` line after
each failed attempt, and gives up in under forty seconds with `migrate.failed`
and the reason, so the failed Job still has a pod and a log to read
(`kubectl logs job/<release>-migrate`). After a failed first install, remove
the failed release with `helm uninstall <release>` before you install again: a
second `helm install` under the same name is refused while it exists.

The hook reads its configuration from a `<release>-migrate` ConfigMap and, when
this chart renders the Secret rather than being handed an `existingSecret`, a
`<release>-migrate` Secret. Both are hook resources of their own at weight `-5`,
deleted once the Job succeeds. They are copies on purpose: a `pre-upgrade` hook
runs _before_ Helm updates the release's own resources, so a hook that read the
release ConfigMap would read the previous revision's values every time.

The hook runs under a ServiceAccount of its own, `<fullname>-migrate`, a hook
resource like the two copies, because a `pre-install` hook runs before the
release's ServiceAccount exists. An upgrade of an older release moves it off the
chart-created account, so anything attached to that account by hand — an image
pull secret, a cloud identity annotation, a mesh policy — no longer applies to
the hook. `imagePullSecrets` reaches the hook's pod as well as the app's; for the
rest, set `serviceAccount.create: false` and `serviceAccount.name` to an account
you manage, which the hook then uses too.

A change to `config` rolls the pods by itself: the Deployment carries a
`checksum/config` annotation. A `checksum/secret` annotation joins it only when
this chart renders the Secret — Helm cannot hash a Secret it does not render, so
an `existingSecret` gets none. After rotating a value in an `existingSecret`,
roll the pods yourself:

```bash
kubectl rollout restart deploy/<fullname>
```

Without it the pods keep the old value, which is easy to mistake for the
rotation not having taken — rotating `SESSION_SECRET` invalidates every session,
so the difference is visible.

Two things changed with asset storage that an upgrade of an older release will
notice. The memory limit went from `512Mi` to `768Mi`, because an image
transform of a 50-megapixel original holds about 200 MB on its own — a pod that
kept the old limit would be OOM-killed mid-upload rather than answering 413. And
an install left on the default `disk` backend **creates a PersistentVolumeClaim
on upgrade**: point `assets.disk.existingClaim` at a claim you already have, or
set `assets.backend: s3`, if you would rather it did not.

Two more things an upgrade of an older release will notice. An `existingSecret`
that already holds `ASSET_SIGNING_SECRET` is now read without
`secret.assetSigningSecret` set to opt it in, so such an install starts signing
asset links with that key after the upgrade, and links signed before the
upgrade stop verifying, once: sign them again. A non-empty value there under 32
characters, ignored until now, is refused by the configuration, so the upgrade
stops at the migration: make it at least 32 characters, or remove it. And each
pod now runs two image resizes at a time by default, not four;
`config.assetTransformConcurrency` changes it, together with the memory limit.
A third resize asked of a pod while two are running answers 503 with
`Retry-After`; it does not queue. An `extraEnv` entry for
`ASSET_TRANSFORM_CONCURRENCY` from before still wins over the new value, since
`env` takes precedence over the ConfigMap the pods read with `envFrom`.

## Values

| Key                                          | Default                                                                     | What it does                                                                                                                                                                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `replicaCount`                               | `1`                                                                         | App pods. `1` because the default backend is `disk` on RWO.                                                                                                                                                                       |
| `image.repository`                           | `''`                                                                        | **Required.** The image built from this repository.                                                                                                                                                                               |
| `image.tag`                                  | `''`                                                                        | Falls back to the chart's `appVersion`. Pin a real tag.                                                                                                                                                                           |
| `image.pullPolicy`                           | `IfNotPresent`                                                              |                                                                                                                                                                                                                                   |
| `imagePullSecrets`                           | `[]`                                                                        | e.g. `[{ name: docr }]`.                                                                                                                                                                                                          |
| `nameOverride` / `fullnameOverride`          | `''`                                                                        | Override the generated names.                                                                                                                                                                                                     |
| `serviceAccount.create`                      | `true`                                                                      | A ServiceAccount for the app. The migrate hook gets its own, `<fullname>-migrate`.                                                                                                                                                |
| `serviceAccount.name`                        | `''`                                                                        | Generated from the release name when empty.                                                                                                                                                                                       |
| `podAnnotations`                             | `{}`                                                                        | Added alongside the checksum annotations.                                                                                                                                                                                         |
| `podSecurityContext`                         | `runAsNonRoot`, uid/gid/fsGroup `1000`                                      | The image's `node` user.                                                                                                                                                                                                          |
| `securityContext`                            | no privilege escalation, `readOnlyRootFilesystem`, all capabilities dropped | Nothing is written to the root filesystem.                                                                                                                                                                                        |
| `service.type`                               | `ClusterIP`                                                                 |                                                                                                                                                                                                                                   |
| `service.port`                               | `80`                                                                        | The container always listens on `3000`.                                                                                                                                                                                           |
| `ingress.enabled`                            | `false`                                                                     |                                                                                                                                                                                                                                   |
| `ingress.className`                          | `nginx`                                                                     |                                                                                                                                                                                                                                   |
| `ingress.host`                               | `''`                                                                        | **Required when enabled.** Match `config.baseUrl`'s host.                                                                                                                                                                         |
| `ingress.annotations`                        | `{}`                                                                        | Merged after the two the chart derives.                                                                                                                                                                                           |
| `ingress.tls.enabled`                        | `true`                                                                      |                                                                                                                                                                                                                                   |
| `ingress.tls.issuer`                         | `''`                                                                        | A cert-manager ClusterIssuer. Adds the annotation.                                                                                                                                                                                |
| `ingress.tls.secretName`                     | `''`                                                                        | Defaults to `<release>-tls`.                                                                                                                                                                                                      |
| `resources`                                  | `100m`/`256Mi` requests, `768Mi` limit                                      | One Node process; an image transform holds ~200 MB. Moves with `config.assetTransformConcurrency`.                                                                                                                                |
| `autoscaling.enabled`                        | `false`                                                                     | CPU-based HPA; drops `replicas` when on.                                                                                                                                                                                          |
| `autoscaling.minReplicas` / `maxReplicas`    | `2` / `6`                                                                   |                                                                                                                                                                                                                                   |
| `autoscaling.targetCPUUtilizationPercentage` | `70`                                                                        |                                                                                                                                                                                                                                   |
| `config.baseUrl`                             | `''`                                                                        | **Required.** Where the deployment is reachable.                                                                                                                                                                                  |
| `config.logLevel`                            | `info`                                                                      | `debug`, `info`, `warn` or `error`.                                                                                                                                                                                               |
| `config.trustProxy`                          | `1`                                                                         | Proxy hops in front. The app's own default is `0`.                                                                                                                                                                                |
| `config.authRateLimit`                       | `10`                                                                        | Sign-in attempts per address per window.                                                                                                                                                                                          |
| `config.authRateLimitWindowMs`               | `60000`                                                                     |                                                                                                                                                                                                                                   |
| `config.authRegistration`                    | `open`                                                                      | `closed` turns sign-up off everywhere, a provider's first sign-in included. The install notes show how to make accounts with `user create`.                                                                                       |
| `auth.github.enabled`                        | `false`                                                                     | Sign in with GitHub. Needs `clientId`, `allowedOrgs` and a client secret.                                                                                                                                                         |
| `auth.github.clientId`                       | `''`                                                                        | **Required when enabled.**                                                                                                                                                                                                        |
| `auth.github.allowedOrgs`                    | `''`                                                                        | **Required when enabled.** Comma-separated organisation logins.                                                                                                                                                                   |
| `auth.google.enabled`                        | `false`                                                                     | Sign in with Google. Needs `clientId`, `allowedDomains` and a client secret.                                                                                                                                                      |
| `auth.google.clientId`                       | `''`                                                                        | **Required when enabled.**                                                                                                                                                                                                        |
| `auth.google.allowedDomains`                 | `''`                                                                        | **Required when enabled.** Comma-separated Google Workspace domains.                                                                                                                                                              |
| `config.deliveryRateLimit`                   | `600`                                                                       | Delivery reads per key per window.                                                                                                                                                                                                |
| `config.deliveryRateLimitWindowMs`           | `60000`                                                                     |                                                                                                                                                                                                                                   |
| `config.jsonBodyLimit`                       | `10mb`                                                                      | Largest JSON body read.                                                                                                                                                                                                           |
| `config.shutdownGraceMs`                     | `10000`                                                                     | In-flight drain. Below the grace period.                                                                                                                                                                                          |
| `config.assetPublicUrl`                      | `''`                                                                        | A CDN origin in front of `/d/v1/*/assets/*`. No trailing slash.                                                                                                                                                                   |
| `config.assetMaxBytes`                       | `25mb`                                                                      | Largest single upload. Also sets the ingress `proxy-body-size`.                                                                                                                                                                   |
| `config.assetProjectQuotaBytes`              | `5gb`                                                                       | How much one project may hold. `0` is unlimited.                                                                                                                                                                                  |
| `config.assetImageWidths`                    | `320,640,960,1280,1920,2560`                                                | The `w=` values a variant may be asked at.                                                                                                                                                                                        |
| `config.assetUploadRateLimit`                | `60`                                                                        | Uploads per actor per window.                                                                                                                                                                                                     |
| `config.assetUploadRateLimitWindowMs`        | `60000`                                                                     |                                                                                                                                                                                                                                   |
| `config.assetTransformConcurrency`           | `2`                                                                         | Image resizes one pod runs at once. Raise it only with `resources.limits.memory`: one resize of a 50-megapixel image holds ~200 MB.                                                                                               |
| `config.webhookAllowHttp`                    | `false`                                                                     | `true` accepts `http://` webhook URLs. Never in production.                                                                                                                                                                       |
| `config.webhookAllowPrivateNetworks`         | `false`                                                                     | `true` lets a webhook reach private, loopback and link-local addresses — a consumer in the same cluster.                                                                                                                          |
| `config.webhookTimeoutMs`                    | `10000`                                                                     | How long one delivery attempt waits for the whole response.                                                                                                                                                                       |
| `config.webhookRateLimit`                    | `60`                                                                        | Deliveries per minute per webhook.                                                                                                                                                                                                |
| `config.webhookWorker`                       | `true`                                                                      | `false` keeps these pods out of the delivery loop.                                                                                                                                                                                |
| `config.promotionRateLimit`                  | `100`                                                                       | Compares, promotions and clones per actor per window — one budget across the three. A 20 000-document report is 40 pages to drain and 40 chunks to promote; the rest is headroom.                                                 |
| `config.promotionRateLimitWindowMs`          | `60000`                                                                     | Length of that window.                                                                                                                                                                                                            |
| `serve.api`                                  | `true`                                                                      | `SERVE_API`: the management and delivery APIs, the OAuth sign-in routes and `/about`. Off answers a JSON 404 on `/api` and `/d`.                                                                                                  |
| `serve.dashboard`                            | `true`                                                                      | `SERVE_DASHBOARD`: the dashboard at `/`.                                                                                                                                                                                          |
| `serve.mcp`                                  | `false`                                                                     | `SERVE_MCP`: the MCP endpoint at `/mcp` and its protected-resource metadata. At least one of the three must be on.                                                                                                                |
| `mcp.issuerUrl`                              | `''`                                                                        | `MCP_ISSUER_URL`: where `/mcp` sends an assistant to sign in. Empty is `config.baseUrl`; an MCP-only release names the full one.                                                                                                  |
| `mcp.resourceUrls`                           | `[]`                                                                        | `MCP_RESOURCE_URLS`, joined with commas: the other releases' `/mcp` URLs a token may be issued for.                                                                                                                               |
| `mcp.rateLimit`                              | `300`                                                                       | Calls one token may make to `/mcp` per window.                                                                                                                                                                                    |
| `mcp.rateLimitWindowMs`                      | `60000`                                                                     | Length of that window.                                                                                                                                                                                                            |
| `assets.backend`                             | `disk`                                                                      | `disk` or `s3`. Files have no environments: one storage.                                                                                                                                                                          |
| `assets.disk.mountPath`                      | `/data/assets`                                                              | Where the claim is mounted; `ASSET_DISK_ROOT` matches.                                                                                                                                                                            |
| `assets.disk.existingClaim`                  | `''`                                                                        | A claim you already have. The chart creates one when empty.                                                                                                                                                                       |
| `assets.disk.size`                           | `20Gi`                                                                      | The created claim's request.                                                                                                                                                                                                      |
| `assets.disk.storageClass`                   | `''`                                                                        | Omitted from the claim when empty.                                                                                                                                                                                                |
| `assets.disk.accessMode`                     | `ReadWriteOnce`                                                             | Must be `ReadWriteMany` above one replica, or the render fails.                                                                                                                                                                   |
| `assets.s3.endpoint`                         | `''`                                                                        | **Required under `s3`,** e.g. `https://fra1.digitaloceanspaces.com`.                                                                                                                                                              |
| `assets.s3.region`                           | `us-east-1`                                                                 | Spaces ignores it; the SDK requires one.                                                                                                                                                                                          |
| `assets.s3.bucket`                           | `''`                                                                        | **Required under `s3`.**                                                                                                                                                                                                          |
| `assets.s3.forcePathStyle`                   | `false`                                                                     | `true` for MinIO and most self-hosted stores.                                                                                                                                                                                     |
| `assets.s3.prefix`                           | `''`                                                                        | Key prefix inside the bucket, no leading slash.                                                                                                                                                                                   |
| `existingSecret`                             | `''`                                                                        | A Secret with `MONGO_URI`, `REDIS_URL`, `SESSION_SECRET`, `WEBHOOK_SECRET_KEY` — the two `ASSET_S3_*` keys under `s3`, an `AUTH_*_CLIENT_SECRET` per enabled provider, and optionally `ASSET_SIGNING_SECRET`. Wins over `secret`. |
| `secret.mongoUri` / `secret.redisUrl`        | `''`                                                                        | Derived when the matching subchart is on. With `--set`, write each comma in a list of Mongo members as `\,`: Helm reads a bare one as the end of the value.                                                                       |
| `secret.sessionSecret`                       | `''`                                                                        | Always required unless `existingSecret` is set.                                                                                                                                                                                   |
| `secret.webhookSecretKey`                    | `''`                                                                        | Always required unless `existingSecret` is set. 32 bytes, base64: `openssl rand -base64 32`.                                                                                                                                      |
| `secret.s3AccessKeyId`                       | `''`                                                                        | Required under `s3` unless `existingSecret` is set.                                                                                                                                                                               |
| `secret.s3SecretAccessKey`                   | `''`                                                                        | Required under `s3` unless `existingSecret` is set.                                                                                                                                                                               |
| `secret.assetSigningSecret`                  | `''`                                                                        | Optional: empty leaves `ASSET_SIGNING_SECRET` out of the pod entirely, so the key is derived from `sessionSecret`. An `existingSecret` needs nothing here: its key is read when present.                                          |
| `secret.githubClientSecret`                  | `''`                                                                        | Required when `auth.github.enabled` unless `existingSecret` carries `AUTH_GITHUB_CLIENT_SECRET`.                                                                                                                                  |
| `secret.googleClientSecret`                  | `''`                                                                        | Required when `auth.google.enabled` unless `existingSecret` carries `AUTH_GOOGLE_CLIENT_SECRET`.                                                                                                                                  |
| `migrate.enabled`                            | `true`                                                                      | The `pre-install`/`pre-upgrade` index migration.                                                                                                                                                                                  |
| `migrate.activeDeadlineSeconds`              | `120`                                                                       |                                                                                                                                                                                                                                   |
| `migrate.backoffLimit`                       | `0`                                                                         | No retries: a failure should stop the deploy.                                                                                                                                                                                     |
| `lifecycle.preStopSeconds`                   | `5`                                                                         |                                                                                                                                                                                                                                   |
| `terminationGracePeriodSeconds`              | `30`                                                                        | > `shutdownGraceMs` + `preStopSeconds`.                                                                                                                                                                                           |
| `probes.startup.*`                           | `/healthz`, 2s period, 60 failures                                          | Holds the other two off for up to 2 minutes, so a slow first boot is not restarted.                                                                                                                                               |
| `probes.liveness.*`                          | `/healthz`, 5s delay, 10s period                                            |                                                                                                                                                                                                                                   |
| `probes.readiness.*`                         | `/readyz`, 5s delay, 5s period, 3 failures                                  |                                                                                                                                                                                                                                   |
| `extraEnv`                                   | `[]`                                                                        | `[{ name, value }]` or `[{ name, valueFrom }]`.                                                                                                                                                                                   |
| `mongodb.enabled`                            | `false`                                                                     | Evaluation subchart. Not for production.                                                                                                                                                                                          |
| `mongodb.architecture`                       | `replicaset`                                                                | Must stay `replicaset`.                                                                                                                                                                                                           |
| `mongodb.auth.*`                             | database and user `quillet`                                                 | Passwords are required when enabled.                                                                                                                                                                                              |
| `redis.enabled`                              | `false`                                                                     | Evaluation subchart. Not for production.                                                                                                                                                                                          |
| `redis.architecture`                         | `standalone`                                                                |                                                                                                                                                                                                                                   |
| `redis.auth.*`                               | enabled                                                                     | Password required when enabled.                                                                                                                                                                                                   |

`image.repository`, `config.baseUrl`, `config.trustProxy`, `ingress.host`,
`migrate.activeDeadlineSeconds` and `assets.backend` — with `assets.s3.endpoint`
and `assets.s3.bucket` when the backend is `s3` — are checked by
`values.schema.json`, so a release missing one of them fails at `helm install`
rather than in a crash loop. What the schema cannot check is the _contents_ of
an `existingSecret`: under `s3` it must carry `ASSET_S3_ACCESS_KEY_ID` and
`ASSET_S3_SECRET_ACCESS_KEY`, and `AUTH_GITHUB_CLIENT_SECRET` or
`AUTH_GOOGLE_CLIENT_SECRET` for each provider that is enabled. A missing key
fails the migrate hook, which reads the same keys, and the install or upgrade
with it; with `migrate.enabled: false` it shows as pods that never start. `ASSET_SIGNING_SECRET` is the one optional key: it
is read from the Secret when it is there, and derived from `SESSION_SECRET`
when it is not.

## Operational notes

**The liveness and readiness probes are not interchangeable.** `/readyz` decides whether traffic
arrives, so a shutdown fails it; `/healthz` means _restart this container_ and
answers 200 for as long as the process runs, a drain included. Pointing
`livenessProbe` at `/readyz` would have the kubelet kill pods mid-drain. Do not
repoint either. A `startupProbe`, also on `/healthz`, holds both off until the
first boot answers — up to 60 × 2s — so a slow start is waited for rather than
restarted by the liveness probe.

**Draining.** On `SIGTERM` the process fails `/readyz`, stops accepting
connections, waits up to `SHUTDOWN_GRACE_MS` for in-flight requests, then closes
Mongo and Redis. The `preStop` sleep gives the endpoint controller time to
notice the pod went unready before its listening socket closes, and
`terminationGracePeriodSeconds` must stay above the sum of the two.

**`TRUST_PROXY` is `1` here**, not the application's `0`, because the chart
assumes one ingress hop. Rate limiting is per client address and counts back
exactly that many hops through `X-Forwarded-For`: too low and every caller
shares one budget, too high and a caller mints a fresh one per request. It is a
hop count and never `true`.

**Body size at the edge follows `config.assetMaxBytes`.** The ingress gets
`nginx.ingress.kubernetes.io/proxy-body-size` derived from it rather than from
`config.jsonBodyLimit`, because, a project import aside, the largest body the
app accepts is an upload, not a `sync/bulk` push. An import may be as large as
`IMPORT_MAX_BYTES`, `256mb` unless you set it: to restore a project through the
ingress, write a larger `proxy-body-size` under `ingress.annotations`. The
annotation is one number for every route, so
`assetMaxBytes` must never be set below `jsonBodyLimit` — Helm has no bytes
parser to compare the two spellings and cannot catch it for you. Override
`ingress.annotations` to decouple them: the annotation you write there takes
the derived one's place. The derived value is the file limit plus the 64 KiB
the application allows a multipart upload on top of its file, so a file of
exactly the limit is not refused at the edge, and it is spelled the way nginx
reads a size, whatever spelling the application accepted: `25mb` and `25MB`
become `25664k`, `1gb` becomes `1048640k`, and a size that is not a whole
number of kibibytes is given in bytes. `config.assetMaxBytes`,
`config.jsonBodyLimit` and `config.assetProjectQuotaBytes` written as numbers
in a values file, such as `assetMaxBytes: 26214400`, are read as the whole
numbers they are.

**Disk on DOKS is single-replica.** `assets.backend: disk` is one filesystem
shared by every pod, and DigitalOcean block storage is `ReadWriteOnce`: a second
pod on a second node cannot mount the claim, so half a rollout would come up
with no assets at all. `quillet.assertAssets` refuses that render outright —
`disk` with an access mode other than `ReadWriteMany` and either
`replicaCount > 1` or autoscaling on. Production on DOKS therefore means
`assets.backend: s3` (Spaces), which is also what lets the app scale out.

**Two deployments: public API, internal everything.** The `serve` switches let
one installation split its traffic. Install the chart twice, against the same
Mongo and the same Redis (one `existingSecret` serves both). The public release
faces the internet with the delivery and management APIs only, and scales:

```yaml
# public.yaml — helm install quillet-public ./charts/quillet -f public.yaml
image: { repository: registry.digitalocean.com/acme/quillet, tag: '1.6.3' }
replicaCount: 6
assets:
  backend: s3
  s3: { endpoint: https://fra1.digitaloceanspaces.com, bucket: acme-quillet }
ingress:
  enabled: true
  host: cms.example.com
  tls: { issuer: letsencrypt-prod }
config: { baseUrl: https://cms.example.com }
serve: { api: true, dashboard: false, mcp: false }
existingSecret: quillet-secrets
```

The internal release carries the dashboard and the MCP endpoint behind an
internal ingress, and is where people sign in and approve assistants:

```yaml
# internal.yaml — helm install quillet-internal ./charts/quillet -f internal.yaml
image: { repository: registry.digitalocean.com/acme/quillet, tag: '1.6.3' }
assets:
  backend: s3
  s3: { endpoint: https://fra1.digitaloceanspaces.com, bucket: acme-quillet }
ingress:
  enabled: true
  className: nginx-internal
  host: cms.internal.example.com
  tls: { issuer: letsencrypt-prod }
config: { baseUrl: https://cms.internal.example.com }
serve: { api: true, dashboard: true, mcp: true }
existingSecret: quillet-secrets
```

An internal ingress is enough for assistants that run on people's own machines
— Claude Desktop, Claude Code, LM Studio, Cursor — but not for claude.ai's or
ChatGPT's connectors: those call from the vendor's cloud, so they need `/mcp`
reachable over public HTTPS, and with it the registration and token endpoints
(`/api/v1/oauth/*`) of the release that issues their tokens.

Both share the bucket because files have no environments, and the index
migration runs in both — it is idempotent. An MCP-only release
(`serve: { api: false, dashboard: false, mcp: true }`) is a third shape: set its
`mcp.issuerUrl` to the release that serves the API, and list its `/mcp` URL in
that release's `mcp.resourceUrls`, so a token issued there is accepted here.
Both releases read one database, so a token revoked on either is refused by
both on its next request.

**Statelessness.** Sessions and rate-limit counters live in Redis, so any pod
serves any request. Nothing is written to the root filesystem — it stays
read-only — and assets go to the claim at `assets.disk.mountPath` or to the
bucket; uploads and image transforms spool through the `emptyDir` at `/tmp`
while they are hashed, sniffed and resized.

## Evaluation install

For a throwaway cluster, with no managed database at all. It takes two steps,
because the subcharts' MongoDB and Redis are ordinary release resources, created
only after the pre-install hooks have run, so a migration on the first install
would wait for a database that does not exist yet. The install skips it:

```bash
helm install quillet ./charts/quillet \
  --set image.repository=registry.example.com/quillet \
  --set config.baseUrl=http://localhost:8080 \
  --set mongodb.enabled=true --set mongodb.auth.rootPassword=... --set mongodb.auth.password=... \
  --set redis.enabled=true --set redis.auth.password=... \
  --set secret.sessionSecret="$(openssl rand -hex 32)" \
  --set secret.webhookSecretKey="$(openssl rand -base64 32)" \
  --set migrate.enabled=false --wait
```

and the upgrade, the same command as `helm upgrade` without
`--set migrate.enabled=false`, runs the migration against the stores that now
exist:

```bash
helm upgrade quillet ./charts/quillet \
  --set image.repository=registry.example.com/quillet \
  --set config.baseUrl=http://localhost:8080 \
  --set mongodb.enabled=true --set mongodb.auth.rootPassword=... --set mongodb.auth.password=... \
  --set redis.enabled=true --set redis.auth.password=... \
  --set secret.sessionSecret=<the same value> \
  --set secret.webhookSecretKey=<the same value> \
  --wait
```

`MONGO_URI` and `REDIS_URL` are then derived from the subcharts. Neither
subchart is configured for production: no backups, no monitoring, and the
passwords sit in your shell history.

## Checking a change

Two scripts at the repository root check the chart, and they prove different
things.

`scripts/chart-check.sh` lints the chart and renders it in the shapes that
matter — minimal values with an `existingSecret`, inline secrets with
autoscaling, a render that must fail for want of a secret, the evaluation
install, both asset backends (the claim and its mount on `disk`, the refusal of
`disk` above one replica, the bucket's ConfigMap and Secret keys on `s3`), and
the values of a release older than the startup probe — asserting the
operational contract above. It proves what the chart renders. It never talks to
a cluster, so it cannot prove that the hooks, the probes and the image agree.

`scripts/chart-install-smoke.sh` does: it installs the chart, with an image
already built (`TAG`, default `quillet:local`), into a throwaway kind cluster
beside a one-member replica set and a Redis, upgrades it, makes and recovers an
account with registration closed, and deletes the cluster. It needs docker,
kind, kubectl and helm. A release waits on both.
