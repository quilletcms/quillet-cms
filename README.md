# Quillet

Quillet is a self-hosted headless CMS. Content managers write, translate and publish in a
dashboard, engineers can keep the same content as files in a repository, and a site reads only
what has been published, through a cached, read-only API.

- **Versions and publishing.** Every save adds a version and keeps the earlier ones. Readers see
  nothing new until someone publishes.
- **Locales with fallback.** A translation holds only the fields it translates. The rest are read
  from the default locale, one field at a time.
- **Components and pages.** A component is a JSON Schema built in the dashboard, and every save is
  checked against it. A page can be previewed on your real site before it goes live.
- **Environments and promotion.** Each environment holds its own copy of the content, and
  promotion moves the changes you choose from one to another.
- **Files and images.** A file is public or private, and an image is served at set widths and
  formats.
- **Delivery.** A separate read API serves published content with `ETag`s and a cache, and comes
  with search and signed webhooks.
- **MCP server.** An AI assistant can read, write and publish as you, within the scopes you
  approve.

**Website and documentation: [quillet.kozakov.dev](https://quillet.kozakov.dev)**

## Run it

Quillet ships as one Docker image, [`iegork/quillet`](https://hub.docker.com/r/iegork/quillet),
built for `linux/amd64` and `linux/arm64`:

```bash
docker pull iegork/quillet
```

One container serves the dashboard at `/`, the management API under `/api/v1` and the delivery
API under `/d/v1`, all on port 3000. It needs MongoDB running as a replica set, and Redis. Five
variables have no default: `MONGO_URI`, `REDIS_URL`, `SESSION_SECRET`, `BASE_URL` and
`WEBHOOK_SECRET_KEY`. Outside a quick trial, pin a version such as `iegork/quillet:1.6`.

- [Run with Docker](https://quillet.kozakov.dev/docs/install/run-with-docker/) has a complete
  Compose file and the steps to the first account.
- [Kubernetes with Helm](https://quillet.kozakov.dev/docs/install/kubernetes-with-helm/) deploys
  the same image with the chart in [`charts/quillet`](charts/quillet).
- [Configuration reference](https://quillet.kozakov.dev/docs/install/configuration/) lists every
  variable.
- [Upgrades, migrations and health](https://quillet.kozakov.dev/docs/install/upgrades-and-health/)
  covers a new version, the migration and the probes.

## Use it from code

| Package                                                            | What it is                                          | Guides                                                  |
| ------------------------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------- |
| [`@quilletcms/sdk`](https://www.npmjs.com/package/@quilletcms/sdk) | JavaScript read client, with a Next.js entry point  | [JavaScript SDK](https://quillet.kozakov.dev/docs/sdk/) |
| [`quilletcms`](https://pypi.org/project/quilletcms/)               | Python read client, for Django and FastAPI          | [Python SDK](https://quillet.kozakov.dev/docs/python/)  |
| [`@quilletcms/cli`](https://www.npmjs.com/package/@quilletcms/cli) | Command line: content as files, publishing, backups | [Command line](https://quillet.kozakov.dev/docs/cli/)   |

Code in any other language reads the
[delivery API](https://quillet.kozakov.dev/docs/api/delivery-api/) and writes through the
[management API](https://quillet.kozakov.dev/docs/api/management-api/) over HTTP.
[`openapi.json`](openapi.json) is the contract of both.

## Documentation

- [Start here](https://quillet.kozakov.dev/docs/start/): what Quillet is, a quick start for
  engineers, and a content manager's first day.
- [Concepts](https://quillet.kozakov.dev/docs/concepts/): documents, versions, locales,
  components, environments, delivery and access.
- [Install and configure](https://quillet.kozakov.dev/docs/install/): Docker, Kubernetes,
  sign-in providers, file storage and upgrades.
- [Working in the dashboard](https://quillet.kozakov.dev/docs/editing/): writing, media,
  translations, publishing and history.
- [Modelling content](https://quillet.kozakov.dev/docs/modelling/): the content model, components,
  pages and generated types.
- [APIs and webhooks](https://quillet.kozakov.dev/docs/api/): authentication, both APIs, webhooks
  and the MCP server.
- [Operating a project](https://quillet.kozakov.dev/docs/operate/): environments, promotion,
  backups, the search index, accounts and limits.

## Changelog and contributing

[CHANGELOG.md](CHANGELOG.md) lists what each release changed.
[CONTRIBUTING.md](CONTRIBUTING.md) covers running this repository locally, its tests, and the
image and chart checks.

## Licence

MIT
