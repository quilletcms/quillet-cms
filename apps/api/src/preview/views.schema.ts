import { z } from 'zod'
import { isoDateTime } from '../openapi/wire'

/** `PreviewTokenView`: what `POST …/preview-tokens` answers. */
export const previewTokenViewSchema = z
  .strictObject({
    token: z.string(),
    expiresAt: isoDateTime,
    url: z.string(),
  })
  .meta({
    description:
      'A short-lived pass to one document, in one locale, of one environment, and the ' +
      'address to open it at. **This is the only view in this API that carries a ' +
      'token.** It is valid for fifteen minutes from the moment it was minted, it is ' +
      'not stored anywhere and cannot be revoked one at a time, and it is not a ' +
      'credential for the management API: a preview read needs the site’s delivery key ' +
      'as well. Treat `url` as the secret it contains — anyone holding it sees that ' +
      'draft, and the drafts it references, until it expires. `token` is never logged ' +
      'by the API and appears in no error message.',
  })
