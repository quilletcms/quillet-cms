# Changelog

All notable changes to Quillet are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). A `vX.Y.Z` tag publishes the
matching section as the GitHub release notes and `quilletcms/quillet:X.Y.Z` on Docker Hub.

## [Unreleased]

## [1.0.0] - 2026-10-19

The first public release.

### Added

- A management API under `/api/v1`: projects, environments, locales, documents with versions
  and explicit publishing, folders, schemas and components, a content index, environment
  comparison and promotion, and a full-fidelity export and import of a project.
- A delivery API under `/d/v1`: published content only, read with a delivery key, with
  `ETag` and `Cache-Control` on every answer, reference and asset inlining, locale fallback,
  search, and draft preview for a website.
- A dashboard served by the same process: a Markdown and JSON editor, the component builder,
  the media library with image variants and private files, the editorial work queue, webhooks
  with their delivery log, and settings for members, keys and personal access tokens.
- Sign in with a password, with GitHub restricted to allowed organisations, or with Google
  restricted to allowed Workspace domains; registration can be closed.
- Webhooks signed with a rotating secret, delivered with retries and a per-subscription pause.
- Asset storage on a mounted disk or any S3-compatible bucket, with an optional CDN in front
  of the API.
- One Docker image carrying all three surfaces, and a Helm chart that deploys it.
