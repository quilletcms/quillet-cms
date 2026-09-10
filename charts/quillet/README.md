# quillet

Quillet CMS on Kubernetes: one image serving the management API, the delivery
API and the dashboard, plus the index migration that has to run before new pods
take traffic.

Mongo and Redis are **external by default** — a managed database and a managed
cache, pointed at by URI. The `mongodb` and `redis` subcharts exist for a
self-contained evaluation install and are off unless you turn them on.

## Install

Build and push the image first (`docker build --platform linux/amd64 …` from
the repository root; see the repository README).

Create the Secret. Its three keys are the ones the application refuses to start
without, and keeping them out of `values.yaml` keeps them out of your history:

```bash
kubectl create secret generic quillet-secrets \
  --from-literal=MONGO_URI='mongodb+srv://user:pw@cluster/quillet?replicaSet=rs0' \
  --from-literal=REDIS_URL='rediss://:pw@cache:25061' \
  --from-literal=SESSION_SECRET="$(openssl rand -hex 32)"
```

`MONGO_URI` must address a **replica set**: Quillet writes with multi-document
transactions, which a standalone `mongod` refuses. `SESSION_SECRET` must be at
least 32 characters, and rotating it invalidates every session.

Then the values — this is the whole minimal file:

```yaml
# values.yaml
image:
  repository: registry.digitalocean.com/acme/quillet
  tag: '1.0.0'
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

## Upgrade

```bash
helm upgrade quillet ./charts/quillet -f values.yaml --set image.tag=1.1.0 --wait
```

Every upgrade runs the index migration first, as a `pre-upgrade` hook
(`syncIndexes()` — it creates what is missing, drops what the schemas stopped
declaring, and does nothing when the two agree). The hook's `backoffLimit` is
`0` and its `activeDeadlineSeconds` `120`, so a failed or hung migration stops
the rollout instead of letting new pods reach a database whose indexes do not
match their expectations.

The hook reads its configuration from a `<release>-migrate` ConfigMap and, when
this chart renders the Secret rather than being handed an `existingSecret`, a
`<release>-migrate` Secret. Both are hook resources of their own at weight `-5`,
deleted once the Job succeeds. They are copies on purpose: a `pre-upgrade` hook
runs _before_ Helm updates the release's own resources, so a hook that read the
release ConfigMap would read the previous revision's values every time.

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

## Values

| Key                                          | Default                                                                     | What it does                                                                  |
| -------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `replicaCount`                               | `2`                                                                         | App pods. Ignored when `autoscaling.enabled`.                                 |
| `image.repository`                           | `''`                                                                        | **Required.** The image built from this repository.                           |
| `image.tag`                                  | `''`                                                                        | Falls back to the chart's `appVersion`. Pin a real tag.                       |
| `image.pullPolicy`                           | `IfNotPresent`                                                              |                                                                               |
| `imagePullSecrets`                           | `[]`                                                                        | e.g. `[{ name: docr }]`.                                                      |
| `nameOverride` / `fullnameOverride`          | `''`                                                                        | Override the generated names.                                                 |
| `serviceAccount.create`                      | `true`                                                                      | A ServiceAccount for the app and the hook.                                    |
| `serviceAccount.name`                        | `''`                                                                        | Generated from the release name when empty.                                   |
| `podAnnotations`                             | `{}`                                                                        | Added alongside the checksum annotations.                                     |
| `podSecurityContext`                         | `runAsNonRoot`, uid/gid/fsGroup `1000`                                      | The image's `node` user.                                                      |
| `securityContext`                            | no privilege escalation, `readOnlyRootFilesystem`, all capabilities dropped | The app writes nowhere on disk.                                               |
| `service.type`                               | `ClusterIP`                                                                 |                                                                               |
| `service.port`                               | `80`                                                                        | The container always listens on `3000`.                                       |
| `ingress.enabled`                            | `false`                                                                     |                                                                               |
| `ingress.className`                          | `nginx`                                                                     |                                                                               |
| `ingress.host`                               | `''`                                                                        | **Required when enabled.** Match `config.baseUrl`'s host.                     |
| `ingress.annotations`                        | `{}`                                                                        | Merged after the two the chart derives.                                       |
| `ingress.tls.enabled`                        | `true`                                                                      |                                                                               |
| `ingress.tls.issuer`                         | `''`                                                                        | A cert-manager ClusterIssuer. Adds the annotation.                            |
| `ingress.tls.secretName`                     | `''`                                                                        | Defaults to `<release>-tls`.                                                  |
| `resources`                                  | `100m`/`256Mi` requests, `512Mi` limit                                      | One Node process.                                                             |
| `autoscaling.enabled`                        | `false`                                                                     | CPU-based HPA; drops `replicas` when on.                                      |
| `autoscaling.minReplicas` / `maxReplicas`    | `2` / `6`                                                                   |                                                                               |
| `autoscaling.targetCPUUtilizationPercentage` | `70`                                                                        |                                                                               |
| `config.baseUrl`                             | `''`                                                                        | **Required.** Where the deployment is reachable.                              |
| `config.logLevel`                            | `info`                                                                      | `debug`, `info`, `warn` or `error`.                                           |
| `config.trustProxy`                          | `1`                                                                         | Proxy hops in front. The app's own default is `0`.                            |
| `config.authRateLimit`                       | `10`                                                                        | Sign-in attempts per address per window.                                      |
| `config.authRateLimitWindowMs`               | `60000`                                                                     |                                                                               |
| `config.deliveryRateLimit`                   | `600`                                                                       | Delivery reads per key per window.                                            |
| `config.deliveryRateLimitWindowMs`           | `60000`                                                                     |                                                                               |
| `config.jsonBodyLimit`                       | `10mb`                                                                      | Also sets the ingress `proxy-body-size`.                                      |
| `config.shutdownGraceMs`                     | `10000`                                                                     | In-flight drain. Below the grace period.                                      |
| `existingSecret`                             | `''`                                                                        | A Secret with `MONGO_URI`, `REDIS_URL`, `SESSION_SECRET`. Wins over `secret`. |
| `secret.mongoUri` / `secret.redisUrl`        | `''`                                                                        | Derived when the matching subchart is on.                                     |
| `secret.sessionSecret`                       | `''`                                                                        | Always required unless `existingSecret` is set.                               |
| `migrate.enabled`                            | `true`                                                                      | The `pre-install`/`pre-upgrade` index migration.                              |
| `migrate.activeDeadlineSeconds`              | `120`                                                                       |                                                                               |
| `migrate.backoffLimit`                       | `0`                                                                         | No retries: a failure should stop the deploy.                                 |
| `lifecycle.preStopSeconds`                   | `5`                                                                         |                                                                               |
| `terminationGracePeriodSeconds`              | `30`                                                                        | > `shutdownGraceMs` + `preStopSeconds`.                                       |
| `probes.liveness.*`                          | `/healthz`, 5s delay, 10s period                                            |                                                                               |
| `probes.readiness.*`                         | `/readyz`, 5s delay, 5s period, 3 failures                                  |                                                                               |
| `extraEnv`                                   | `[]`                                                                        | `[{ name, value }]` or `[{ name, valueFrom }]`.                               |
| `mongodb.enabled`                            | `false`                                                                     | Evaluation subchart. Not for production.                                      |
| `mongodb.architecture`                       | `replicaset`                                                                | Must stay `replicaset`.                                                       |
| `mongodb.auth.*`                             | database and user `quillet`                                                 | Passwords are required when enabled.                                          |
| `redis.enabled`                              | `false`                                                                     | Evaluation subchart. Not for production.                                      |
| `redis.architecture`                         | `standalone`                                                                |                                                                               |
| `redis.auth.*`                               | enabled                                                                     | Password required when enabled.                                               |

`image.repository`, `config.baseUrl`, `config.trustProxy`, `ingress.host` and
`migrate.activeDeadlineSeconds` are checked by `values.schema.json`, so a
release missing one of them fails at `helm install` rather than in a crash loop.

## Operational notes

**The two probes are not interchangeable.** `/readyz` decides whether traffic
arrives, so a shutdown fails it; `/healthz` means _restart this container_ and
answers 200 for as long as the process runs, a drain included. Pointing
`livenessProbe` at `/readyz` would have the kubelet kill pods mid-drain. Do not
repoint either.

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

**Body size.** The ingress gets
`nginx.ingress.kubernetes.io/proxy-body-size` derived from
`config.jsonBodyLimit`, so a `sync/bulk` push of up to 500 documents is not cut
at the edge by a proxy stricter than the app.

**Statelessness.** Sessions and rate-limit counters live in Redis, so any pod
serves any request and replicas scale freely. Nothing is written to disk: the
root filesystem is read-only, with an `emptyDir` at `/tmp`.

## Evaluation install

For a throwaway cluster, with no managed database at all:

```bash
helm install quillet ./charts/quillet \
  --set image.repository=registry.example.com/quillet \
  --set config.baseUrl=http://localhost:8080 \
  --set mongodb.enabled=true --set mongodb.auth.rootPassword=... --set mongodb.auth.password=... \
  --set redis.enabled=true --set redis.auth.password=... \
  --set secret.sessionSecret="$(openssl rand -hex 32)"
```

`MONGO_URI` and `REDIS_URL` are then derived from the subcharts. Neither
subchart is configured for production: no backups, no monitoring, and the
passwords sit in your shell history.

## Checking a change

`scripts/chart-check.sh` at the repository root lints the chart and renders it
in the shapes that matter — minimal values with an `existingSecret`, inline
secrets with autoscaling, a render that must fail for want of a secret, and the
evaluation install — asserting the operational contract above. It never talks to
a cluster.
