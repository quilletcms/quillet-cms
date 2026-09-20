import { useMutation } from '@tanstack/react-query'
import { api } from '../client'
import type { components, operations } from '../schema'

export type PreviewTokenView = components['schemas']['PreviewTokenView']
type MintBody =
  operations['environments.previewToken']['requestBody']['content']['application/json']

const MINT = '/api/v1/projects/{project}/envs/{env}/preview-tokens'

/**
 * Mints a pass to one draft on the customer's own site.
 *
 * A mutation with **no cache of its own and `gcTime: 0`**, exactly as
 * `useCreateWebhook` handles a secret: the answer carries a token that opens
 * unpublished content for fifteen minutes, and a settled mutation is otherwise
 * kept five minutes holding its response. Nothing is invalidated, because
 * nothing on the server changed — minting writes no row.
 */
export function useMintPreviewToken(slug: string, env: string) {
  return useMutation({
    mutationFn: async (body: MintBody): Promise<PreviewTokenView> =>
      (await api.POST(MINT, { params: { path: { project: slug, env } }, body })).data!,
    gcTime: 0,
  })
}
