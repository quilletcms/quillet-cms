import { describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { HttpResponse, http } from 'msw'
import {
  useCreateWebhook,
  useDeliveries,
  useDelivery,
  useDeleteWebhook,
  useRedeliver,
  useRotateSecret,
  useTestWebhook,
  useUpdateWebhook,
  useWebhook,
  useWebhooks,
} from '@/api/hooks/webhooks'
import { isApiError } from '@/api/errors'
import { fx } from '../msw/fixtures'
import { renderHookWithProviders } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'

const WEBHOOKS = '/api/v1/projects/:project/webhooks'
const valid = {
  name: 'Marketing site',
  url: 'https://www.example.com/api/quillet/ok',
  events: ['content.published' as const],
  envs: ['main'],
}

describe('the webhooks hooks', () => {
  it("lists a project's webhooks, oldest first, with the snippet on every one", async () => {
    const { result } = renderHookWithProviders(() => useWebhooks('acme'))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toHaveLength(1)
    expect(result.current.data![0]).toMatchObject({ name: 'Marketing site', active: true })
    expect(result.current.data![0].verifySnippet).toBe(fx.verifySnippet)
  })

  // `useWebhook` is the one-row read behind the deliveries sheet, which asks
  // for it again after a rotate: the listing's copy would still carry the old
  // `updatedAt`.
  it('reads one webhook on its own', async () => {
    const { result } = renderHookWithProviders(() => useWebhook('acme', state.webhooks[0].id))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toMatchObject({ id: state.webhooks[0].id, name: 'Marketing site' })
  })

  it('creates one and answers with the secret, which the listing never carries', async () => {
    const { result } = renderHookWithProviders(() => useCreateWebhook('acme'))
    const created = await result.current.mutateAsync(valid)
    expect(created.secret).toMatch(/^whsec_/)
    expect(state.webhooks.at(-1)).not.toHaveProperty('secret')
    expect(state.webhooks.at(-1)).toMatchObject({ name: 'Marketing site', envs: ['main'] })
  })

  it('refuses a URL at a private address under the field it is about', async () => {
    const { result } = renderHookWithProviders(() => useCreateWebhook('acme'))
    await expect(
      result.current.mutateAsync({ ...valid, url: 'https://10.0.0.1/hook' }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        isApiError(err) &&
        err.status === 422 &&
        err.message === 'Could not save the webhook.' &&
        err.fields.url === 'This host resolves to a private address, which webhooks cannot reach.',
    )
  })

  it('refuses the twenty-first webhook as a whole-body problem', async () => {
    state.webhooks = Array.from({ length: 20 }, (_, index) => ({
      ...fx.webhookView,
      id: `66f1${String(index).padStart(20, '0')}`,
      name: `Hook ${index}`,
    }))
    const { result } = renderHookWithProviders(() => useCreateWebhook('acme'))
    await expect(result.current.mutateAsync(valid)).rejects.toSatisfy(
      (err: unknown) =>
        isApiError(err) && err.fields._form === 'A project may have at most 20 webhooks.',
    )
  })

  it('patches only what it is given, and turning it on clears the pause', async () => {
    state.webhooks[0].active = false
    state.webhooks[0].paused = { at: '2026-09-12T09:00:00.000Z', reason: 'Twenty attempts failed.' }
    state.webhooks[0].consecutiveFailures = 20
    const { result } = renderHookWithProviders(() => useUpdateWebhook('acme'))
    const patched = await result.current.mutateAsync({
      id: state.webhooks[0].id,
      body: { active: true },
    })
    expect(patched).toMatchObject({ active: true, paused: null, consecutiveFailures: 0 })
    expect(patched.name).toBe('Marketing site')
  })

  it('rotates the secret and answers with the new one', async () => {
    const { result } = renderHookWithProviders(() => useRotateSecret('acme'))
    const rotated = await result.current.mutateAsync(state.webhooks[0].id)
    expect(rotated.secret).toMatch(/^whsec_/)
    expect(rotated.id).toBe(state.webhooks[0].id)
  })

  it('deletes one, cascades its deliveries, and refuses a second delete', async () => {
    const id = state.webhooks[0].id
    const { result } = renderHookWithProviders(() => useDeleteWebhook('acme'))
    await result.current.mutateAsync(id)
    expect(state.webhooks).toHaveLength(0)
    expect(state.deliveries.has(id)).toBe(false)
    await expect(result.current.mutateAsync(id)).rejects.toSatisfy(
      (err: unknown) => isApiError(err) && err.status === 404 && err.message === 'No such webhook.',
    )
  })

  it('sends a test event synchronously and reports what the endpoint answered', async () => {
    const { result } = renderHookWithProviders(() => useTestWebhook('acme'))
    const delivery = await result.current.mutateAsync(state.webhooks[0].id)
    expect(delivery).toMatchObject({ event: 'ping', status: 'delivered', lastCode: 204 })
    expect(state.webhooks[0].lastDelivery).toMatchObject({ status: 'delivered', code: 204 })
  })

  it("reports a dead endpoint as a failure with the API's sentence", async () => {
    state.webhooks[0].url = 'https://www.example.com/api/quillet/down'
    const { result } = renderHookWithProviders(() => useTestWebhook('acme'))
    const delivery = await result.current.mutateAsync(state.webhooks[0].id)
    expect(delivery).toMatchObject({
      status: 'failed',
      lastCode: 503,
      lastError: 'The endpoint answered 503.',
    })
  })

  it('refuses a test event while the webhook is off, and past ten a minute', async () => {
    state.webhooks[0].active = false
    const { result } = renderHookWithProviders(() => useTestWebhook('acme'))
    await expect(result.current.mutateAsync(state.webhooks[0].id)).rejects.toSatisfy(
      (err: unknown) =>
        isApiError(err) &&
        err.message === 'Could not send the test event.' &&
        err.fields._form === 'Turn the webhook on to send a test event.',
    )
    state.webhooks[0].active = true
    state.testEventsLeft = 0
    await expect(result.current.mutateAsync(state.webhooks[0].id)).rejects.toSatisfy(
      (err: unknown) => isApiError(err) && err.status === 429,
    )
  })

  it('pages the deliveries by cursor, newest first, and filters by status', async () => {
    const id = state.webhooks[0].id
    const { result } = renderHookWithProviders(() => useDeliveries('acme', id, undefined))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    // The seed writes three, and the double's page is two.
    expect(result.current.items).toHaveLength(2)
    expect(result.current.hasNextPage).toBe(true)
    result.current.fetchNextPage()
    await waitFor(() => expect(result.current.items).toHaveLength(3))
    expect(result.current.items.map((row) => row.id)).toEqual(
      [...result.current.items].sort((a, b) => b.id.localeCompare(a.id)).map((row) => row.id),
    )

    const failed = renderHookWithProviders(() => useDeliveries('acme', id, 'failed'))
    await waitFor(() => expect(failed.result.current.isSuccess).toBe(true))
    expect(failed.result.current.items.every((row) => row.status === 'failed')).toBe(true)
  })

  it('refuses a cursor it did not issue', async () => {
    server.use(
      http.get(`${WEBHOOKS}/:id/deliveries`, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not list the deliveries.',
            fields: { cursor: 'This cursor is not one the API issued.' },
          },
          { status: 422 },
        ),
      ),
    )
    const { result } = renderHookWithProviders(() =>
      useDeliveries('acme', state.webhooks[0].id, undefined),
    )
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(isApiError(result.current.error)).toBe(true)
  })

  it('reads one delivery whole: payload, attempts and the response excerpt', async () => {
    const id = state.webhooks[0].id
    const row = state.deliveries.get(id)![0]
    const { result } = renderHookWithProviders(() => useDelivery('acme', id, row.id))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toMatchObject({
      payload: { occurredAt: expect.any(String) },
      response: expect.any(String),
    })
    expect(result.current.data!.log.length).toBeGreaterThan(0)
  })

  it('redelivers as a new row that remembers where it came from', async () => {
    const id = state.webhooks[0].id
    const original = state.deliveries.get(id)![0]
    const { result } = renderHookWithProviders(() => useRedeliver('acme', id))
    const fresh = await result.current.mutateAsync(original.id)
    expect(fresh.id).not.toBe(original.id)
    expect(fresh).toMatchObject({
      redeliveredFrom: original.id,
      status: 'pending',
      attempts: 0,
      event: original.event,
    })
    expect(state.deliveries.get(id)![0].id).toBe(fresh.id)
  })

  it('refuses a redelivery while the webhook is off', async () => {
    const id = state.webhooks[0].id
    state.webhooks[0].active = false
    const { result } = renderHookWithProviders(() => useRedeliver('acme', id))
    await expect(result.current.mutateAsync(state.deliveries.get(id)![0].id)).rejects.toSatisfy(
      (err: unknown) =>
        isApiError(err) &&
        err.message === 'Could not redeliver.' &&
        err.fields._form === 'Turn the webhook on to redeliver.',
    )
  })

  it('refuses everything to anybody but an owner', async () => {
    state.role = 'editor'
    const { result } = renderHookWithProviders(() => useWebhooks('acme'))
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(isApiError(result.current.error) && result.current.error.status).toBe(403)
  })
})
