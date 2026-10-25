import { z } from 'zod'

/**
 * What `GET /api/v1/about` answers: which build of Quillet is running.
 *
 * `version` is the API package's own, which a release tags the image with
 * (`iegork/quillet:1.1.0`). `revision` is the commit the image was built from,
 * when the build said (`BUILD_REVISION`), and `null` when it did not — a
 * checkout running from source, or an image built without the argument. It is
 * what tells two `sha-` tagged images of the same version apart.
 */
export const aboutViewSchema = z
  .strictObject({
    version: z.string(),
    revision: z.string().nullable(),
  })
  .meta({
    description:
      'Which build of Quillet this is: the package version a release tags the image ' +
      'with, and the commit it was built from when the build recorded one.',
  })

export type AboutView = z.infer<typeof aboutViewSchema>
